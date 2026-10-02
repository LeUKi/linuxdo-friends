import { normalizeEmojiImageDownloadUrl } from "../domain/emojiImages";
import { retryAfterMilliseconds } from "./emojiCatalog";
import { looksLikeChallengeHtml } from "./responseClassifier";

export type EmojiImageFetchResult =
  | { ok: true; blob: Blob; contentType: string; byteLength: number }
  | { ok: false; reason: "challenge" | "rate_limited" | "network_error" | "invalid_response" | "blocked"; message: string; retryAfterMs?: number };

export const MAX_EMOJI_IMAGE_BYTES = 8 * 1024 * 1024;
const supportedTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
export type EmojiImageDecoder = (blob: Blob) => Promise<void>;

export async function fetchEmojiImage(
  inputUrl: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  decode: EmojiImageDecoder = decodeEmojiImage
): Promise<EmojiImageFetchResult> {
  let url: string;
  try { url = normalizeEmojiImageDownloadUrl(inputUrl); }
  catch (error) { return { ok: false, reason: "invalid_response", message: error instanceof Error ? error.message : "表情图片地址无效。" }; }
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  if (signal.aborted) return { ok: false, reason: "network_error", message: "表情图片下载已取消。" };
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetchImpl(url, {
      credentials: new URL(url).hostname === "linux.do" ? "include" : "omit",
      cache: "no-cache",
      redirect: "error",
      headers: { Accept: "image/png,image/jpeg,image/gif,image/webp,image/avif" },
      signal: controller.signal
    });
    const retryAfterMs = retryAfterMilliseconds(response.headers.get("retry-after"));
    if (response.headers.get("cf-mitigated")?.trim().toLowerCase() === "challenge") {
      await response.body?.cancel();
      return { ok: false, reason: "challenge", message: "遇到浏览器验证，已暂停表情图片下载。", retryAfterMs };
    }
    const rawType = response.headers.get("content-type") ?? "";
    const contentType = rawType.split(";", 1)[0].trim().toLowerCase();
    if (!response.ok || !supportedTypes.has(contentType)) {
      const prefix = await readResponsePrefix(response, controller.signal);
      if (looksLikeChallengeHtml(prefix, rawType)) return { ok: false, reason: "challenge", message: "遇到浏览器验证，已暂停表情图片下载。", retryAfterMs };
      if (response.status === 429) return { ok: false, reason: "rate_limited", message: "图片服务器返回限流，已暂停下载。", retryAfterMs };
      if (response.status === 403) return { ok: false, reason: "blocked", message: "图片服务器拒绝访问，已暂停下载。", retryAfterMs };
      if (!response.ok) return { ok: false, reason: "network_error", message: `图片下载失败：HTTP ${response.status}。`, retryAfterMs };
      return { ok: false, reason: "invalid_response", message: "响应不是支持的表情图片（PNG、JPEG、GIF、WebP、AVIF）。" };
    }
    const blob = await readBoundedBlob(response, contentType, controller.signal);
    const prefix = await blob.slice(0, 4096).text();
    if (looksLikeChallengeHtml(prefix, rawType)) return { ok: false, reason: "challenge", message: "遇到浏览器验证，已暂停表情图片下载。", retryAfterMs };
    const validated = await validateEmojiImageBlob(blob, contentType, decode);
    if (controller.signal.aborted) return { ok: false, reason: "network_error", message: signal.aborted ? "表情图片下载已取消。" : "表情图片下载超时。" };
    return validated;
  } catch (error) {
    if (error instanceof ImageTooLargeError) return { ok: false, reason: "invalid_response", message: "单张表情图片不能超过 8 MiB。" };
    return { ok: false, reason: "network_error", message: signal.aborted ? "表情图片下载已取消。" : controller.signal.aborted ? "表情图片下载超时。" : "表情图片下载失败，继续使用旧缓存。" };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

export async function validateEmojiImageBlob(blob: Blob, inputType: string = blob.type, decode: EmojiImageDecoder = decodeEmojiImage): Promise<EmojiImageFetchResult> {
  const contentType = inputType.split(";", 1)[0].trim().toLowerCase();
  if (blob.size > MAX_EMOJI_IMAGE_BYTES) return { ok: false, reason: "invalid_response", message: "单张表情图片不能超过 8 MiB。" };
  if (blob.size === 0) return { ok: false, reason: "invalid_response", message: "表情图片内容为空。" };
  const prefix = await blob.slice(0, 4096).text();
  if (looksLikeChallengeHtml(prefix, inputType)) return { ok: false, reason: "challenge", message: "遇到浏览器验证，已暂停表情图片下载。" };
  if (!supportedTypes.has(contentType)) return { ok: false, reason: "invalid_response", message: "响应不是支持的表情图片（PNG、JPEG、GIF、WebP、AVIF）。" };
  try { await decode(blob); }
  catch { return { ok: false, reason: "invalid_response", message: "表情图片无法解码，继续使用旧缓存。" }; }
  return { ok: true, blob, contentType, byteLength: blob.size };
}

class ImageTooLargeError extends Error {}

async function readResponsePrefix(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let remaining = 4096;
  try {
    while (remaining > 0) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      const prefix = value.subarray(0, remaining);
      remaining -= prefix.byteLength;
      chunks.push(new Uint8Array(prefix).buffer);
    }
    return await new Blob(chunks).text();
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function readBoundedBlob(response: Response, contentType: string, signal: AbortSignal): Promise<Blob> {
  const announcedLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(announcedLength) && announcedLength > MAX_EMOJI_IMAGE_BYTES) {
    await response.body?.cancel();
    throw new ImageTooLargeError();
  }
  if (!response.body) return new Blob([], { type: contentType });
  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let length = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_EMOJI_IMAGE_BYTES) throw new ImageTooLargeError();
      chunks.push(new Uint8Array(value).buffer);
    }
    return new Blob(chunks, { type: contentType });
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
}

async function decodeEmojiImage(blob: Blob): Promise<void> {
  if (typeof createImageBitmap !== "function") throw new Error("当前浏览器不支持图片解码验证。");
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width <= 0 || bitmap.height <= 0) throw new Error("图片尺寸无效。");
  } finally { bitmap.close(); }
}
