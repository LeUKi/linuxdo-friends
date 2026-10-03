import { retryAfterMilliseconds } from "./emojiCatalog";
import { looksLikeChallengeHtml } from "./responseClassifier";
import type { AvatarCacheEntry, RefreshFailureReason } from "../shared/types";

export const MAX_AVATAR_IMAGE_BYTES = 96_000;

const supportedTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);

export type AvatarImageResult =
  | { ok: true; blob: Blob; contentType: string; byteLength: number }
  | { ok: false; reason: RefreshFailureReason; message: string; retryAfterMs?: number };

export type AvatarImageDecoder = (blob: Blob) => Promise<void>;

export function isSupportedAvatarContentType(value: string): boolean {
  return supportedTypes.has(value.split(";", 1)[0].trim().toLowerCase());
}

export async function validateAvatarImageBlob(
  blob: Blob,
  inputType: string = blob.type,
  decode: AvatarImageDecoder = decodeAvatarImage
): Promise<AvatarImageResult> {
  const contentType = inputType.split(";", 1)[0].trim().toLowerCase();
  if (blob.size > MAX_AVATAR_IMAGE_BYTES) return { ok: false, reason: "invalid_response", message: "头像图片不能超过 96 KB。" };
  if (blob.size === 0) return { ok: false, reason: "invalid_response", message: "头像图片内容为空。" };
  const prefix = await blob.slice(0, 4096).text();
  if (looksLikeChallengeHtml(prefix, inputType)) return { ok: false, reason: "challenge", message: "遇到浏览器验证，已暂停头像下载。" };
  if (!isSupportedAvatarContentType(contentType)) {
    return { ok: false, reason: "invalid_response", message: "响应不是支持的头像图片（PNG、JPEG、GIF、WebP、AVIF）。" };
  }
  try {
    await decode(blob);
  } catch {
    return { ok: false, reason: "invalid_response", message: "头像图片无法解码，继续使用旧缓存。" };
  }
  return { ok: true, blob, contentType, byteLength: blob.size };
}

export async function validateAvatarFetchResponse(response: Response, decode?: AvatarImageDecoder): Promise<AvatarImageResult> {
  const retryAfterMs = retryAfterMilliseconds(response.headers.get("retry-after"));
  if (response.headers.get("cf-mitigated")?.trim().toLowerCase() === "challenge") {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, reason: "challenge", message: "遇到浏览器验证，已暂停头像下载。", retryAfterMs };
  }
  const rawType = response.headers.get("content-type") ?? "";
  const contentType = rawType.split(";", 1)[0].trim().toLowerCase();
  if (!response.ok || !supportedTypes.has(contentType)) {
    const prefix = await readResponsePrefix(response).catch(() => "");
    if (looksLikeChallengeHtml(prefix, rawType)) return { ok: false, reason: "challenge", message: "遇到浏览器验证，已暂停头像下载。", retryAfterMs };
    if (response.status === 429) return { ok: false, reason: "rate_limited", message: "linux.do 返回限流，已暂停头像下载。", retryAfterMs };
    if (response.status === 403) return { ok: false, reason: "blocked", message: "linux.do 拒绝访问头像，已暂停下载。", retryAfterMs };
    if (!response.ok) return { ok: false, reason: "network_error", message: `头像加载失败：${response.status}`, retryAfterMs };
    return { ok: false, reason: "invalid_response", message: "响应不是支持的头像图片（PNG、JPEG、GIF、WebP、AVIF）。" };
  }
  let blob: Blob;
  try {
    blob = await readBoundedBlob(response, contentType);
  } catch (error) {
    if (error instanceof AvatarImageTooLargeError) return { ok: false, reason: "invalid_response", message: "头像图片不能超过 96 KB。", retryAfterMs };
    throw error;
  }
  const validated = await validateAvatarImageBlob(blob, contentType, decode);
  return validated.ok ? validated : { ...validated, retryAfterMs };
}

export async function validateCachedAvatar(entry: Pick<AvatarCacheEntry, "dataUrl" | "contentType" | "byteLength">): Promise<boolean> {
  try {
    if (!Number.isSafeInteger(entry.byteLength) || entry.byteLength <= 0 || entry.byteLength > MAX_AVATAR_IMAGE_BYTES) return false;
    if (!isSupportedAvatarContentType(entry.contentType)) return false;
    const prefix = `data:${entry.contentType};base64,`;
    if (!entry.dataUrl.startsWith(prefix)) return false;
    const bytes = Uint8Array.from(atob(entry.dataUrl.slice(prefix.length)), (character) => character.charCodeAt(0));
    if (bytes.length !== entry.byteLength) return false;
    return (await validateAvatarImageBlob(new Blob([bytes], { type: entry.contentType }), entry.contentType)).ok;
  } catch {
    return false;
  }
}

async function decodeAvatarImage(blob: Blob): Promise<void> {
  if (typeof createImageBitmap !== "function") throw new Error("当前浏览器不支持图片解码验证。");
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width <= 0 || bitmap.height <= 0) throw new Error("图片尺寸无效。");
  } finally {
    bitmap.close();
  }
}

class AvatarImageTooLargeError extends Error {}

async function readResponsePrefix(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let remaining = 4096;
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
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

async function readBoundedBlob(response: Response, contentType: string): Promise<Blob> {
  const announcedLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(announcedLength) && announcedLength > MAX_AVATAR_IMAGE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new AvatarImageTooLargeError();
  }
  if (!response.body) {
    const blob = await response.blob();
    if (blob.size > MAX_AVATAR_IMAGE_BYTES) throw new AvatarImageTooLargeError();
    return blob.type === contentType ? blob : new Blob([blob], { type: contentType });
  }
  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_AVATAR_IMAGE_BYTES) throw new AvatarImageTooLargeError();
      chunks.push(new Uint8Array(value).buffer);
    }
    return new Blob(chunks, { type: contentType });
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}
