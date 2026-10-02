import { fetchEmojiImage } from "../api/emojiImages";
import { isContentScriptEmojiImageCommand, normalizeEmojiImagePageUrl } from "../messages/contracts";
import type { ContentScriptEmojiImageCancelResponse, ContentScriptEmojiImageResponse } from "../shared/types";

interface PageEmojiImageDependencies {
  fetchImage?: typeof fetchEmojiImage;
  toDataUrl?: (blob: Blob, signal: AbortSignal) => Promise<string>;
}

interface PageImageRequest {
  url: string;
  controller: AbortController;
  promise: Promise<ContentScriptEmojiImageResponse>;
}

const MAX_PAGE_IMAGE_REQUESTS = 4;
const MAX_CANCELLED_REQUESTS = 128;
const CANCELLED_REQUEST_TTL_MS = 60_000;

export function createPageEmojiImageService(deps: PageEmojiImageDependencies = {}) {
  const active = new Map<string, PageImageRequest>();
  const cancelled = new Map<string, number>();
  const requestImage = deps.fetchImage ?? fetchEmojiImage;
  const toDataUrl = deps.toDataUrl ?? blobToDataUrl;

  function pruneCancelled() {
    const now = Date.now();
    for (const [id, until] of cancelled) if (until <= now) cancelled.delete(id);
    while (cancelled.size > MAX_CANCELLED_REQUESTS) cancelled.delete(cancelled.keys().next().value!);
  }

  function extract(urlInput: string, requestId: string): Promise<ContentScriptEmojiImageResponse> {
    if (!isContentScriptEmojiImageCommand({ type: "linuxdoFriends.extractEmojiImage", url: urlInput, requestId })) {
      return Promise.resolve({ ok: false, requestId, reason: "unavailable", error: "页面内表情图片请求参数或地址无效。", requestCount: 0, requestAttemptedAts: [] });
    }
    pruneCancelled();
    if (cancelled.has(requestId)) return Promise.resolve(cancelledResponse(requestId));
    const url = normalizeEmojiImagePageUrl(urlInput);
    const existing = active.get(requestId);
    if (existing) {
      return existing.url === url ? existing.promise : Promise.resolve({ ok: false, requestId, reason: "unavailable", error: "请求标识已用于另一张表情图片。", requestCount: 0, requestAttemptedAts: [] });
    }
    if (active.size >= MAX_PAGE_IMAGE_REQUESTS) return Promise.resolve({ ok: false, requestId, reason: "unavailable", error: "页面内表情图片请求繁忙，请稍后重试。", requestCount: 0, requestAttemptedAts: [] });
    const controller = new AbortController();
    let attemptedAt: string | undefined;
    let timedOut = false;
    const stats = () => ({ requestCount: attemptedAt ? 1 : 0, requestAttemptedAts: attemptedAt ? [attemptedAt] : [] });
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 20_000);
    const abortResult = new Promise<ContentScriptEmojiImageResponse>((resolve) => {
      controller.signal.addEventListener("abort", () => resolve({ ...cancelledResponse(requestId), error: timedOut ? "页面内表情图片下载超时。" : "页面内表情图片下载已取消。", ...stats() }), { once: true });
    });
    const work = Promise.resolve().then(async (): Promise<ContentScriptEmojiImageResponse> => {
      if (controller.signal.aborted) return cancelledResponse(requestId);
      attemptedAt = new Date().toISOString();
      try {
        const result = await requestImage(url, controller.signal);
        if (controller.signal.aborted) return { ...cancelledResponse(requestId), ...stats() };
        if (!result.ok) return { ok: false, requestId, reason: result.reason, error: result.message, retryAfterMs: result.retryAfterMs, ...stats() };
        const dataUrl = await toDataUrl(result.blob, controller.signal);
        if (controller.signal.aborted) return { ...cancelledResponse(requestId), ...stats() };
        if (!dataUrl.startsWith(`data:${result.contentType};base64,`)) return { ok: false, requestId, reason: "invalid_response", error: "表情图片转换结果无效。", ...stats() };
        return { ok: true, requestId, url, dataUrl, contentType: result.contentType, byteLength: result.byteLength, ...stats() };
      } catch {
        return { ok: false, requestId, reason: "network_error", error: controller.signal.aborted ? "页面内表情图片下载已取消。" : "页面内表情图片下载失败。", ...stats() };
      }
    });
    const request: PageImageRequest = { url, controller, promise: undefined! };
    request.promise = Promise.race([work, abortResult]).finally(() => {
      clearTimeout(timeout);
      if (active.get(requestId) === request) active.delete(requestId);
    });
    active.set(requestId, request);
    return request.promise;
  }

  function cancel(requestId: string): ContentScriptEmojiImageCancelResponse {
    if (!isContentScriptEmojiImageCommand({ type: "linuxdoFriends.cancelEmojiImage", requestId })) return { ok: true, requestId, cancelled: false };
    pruneCancelled();
    cancelled.set(requestId, Date.now() + CANCELLED_REQUEST_TTL_MS);
    pruneCancelled();
    const request = active.get(requestId);
    request?.controller.abort();
    return { ok: true, requestId, cancelled: Boolean(request) };
  }

  return {
    extract,
    cancel,
    dispose() {
      for (const requestId of active.keys()) cancel(requestId);
    }
  };
}

function cancelledResponse(requestId: string): Extract<ContentScriptEmojiImageResponse, { ok: false }> {
  return { ok: false, requestId, reason: "network_error", error: "页面内表情图片下载已取消。", requestCount: 0, requestAttemptedAts: [] };
}

function blobToDataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const cleanup = () => signal.removeEventListener("abort", abort);
    const abort = () => { reader.abort(); cleanup(); reject(new Error("图片转换已取消。")); };
    if (signal.aborted) { reject(new Error("图片转换已取消。")); return; }
    signal.addEventListener("abort", abort, { once: true });
    reader.onload = () => { cleanup(); typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("图片转换失败。")); };
    reader.onerror = () => { cleanup(); reject(reader.error ?? new Error("图片转换失败。")); };
    reader.onabort = () => { cleanup(); reject(new Error("图片转换已取消。")); };
    reader.readAsDataURL(blob);
  });
}

export const pageEmojiImageService = createPageEmojiImageService();
export const extractEmojiImageFromPage = pageEmojiImageService.extract;
export const cancelEmojiImageFromPage = pageEmojiImageService.cancel;
