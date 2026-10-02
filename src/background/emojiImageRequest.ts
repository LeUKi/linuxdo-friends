import { fetchEmojiImage, MAX_EMOJI_IMAGE_BYTES, validateEmojiImageBlob, type EmojiImageFetchResult } from "../api/emojiImages";
import { normalizeEmojiImagePageUrl } from "../messages/contracts";
import type { ContentScriptEmojiImageCommand, ContentScriptEmojiImageResponse } from "../shared/types";

interface Dependencies {
  candidateTabIds(): Promise<number[]>;
  sendMessage(tabId: number, command: ContentScriptEmojiImageCommand): Promise<unknown>;
  fetchImage?: typeof fetchEmojiImage;
}

/** Uses an existing page only for same-origin public image paths. Never opens or reloads a tab. */
export function createEmojiImageRequester(deps: Dependencies) {
  return async (url: string, signal: AbortSignal, beforeFallbackRequest?: () => Promise<boolean>): Promise<EmojiImageFetchResult> => {
    const direct = await (deps.fetchImage ?? fetchEmojiImage)(url, signal);
    if (direct.ok || signal.aborted || direct.reason === "invalid_response" || direct.reason === "rate_limited" || (direct.retryAfterMs ?? 0) > 0) return direct;
    try { normalizeEmojiImagePageUrl(url); } catch { return direct; }
    for (const tabId of await deps.candidateTabIds()) {
      if (signal.aborted) return direct;
      if (beforeFallbackRequest && !await beforeFallbackRequest()) return direct;
      if (signal.aborted) return direct;
      const requestId = crypto.randomUUID();
      let cancel!: () => void;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const cancelled = new Promise<undefined>((resolve) => {
        cancel = () => {
          void deps.sendMessage(tabId, { type: "linuxdoFriends.cancelEmojiImage", requestId }).catch(() => undefined);
          resolve(undefined);
        };
        signal.addEventListener("abort", cancel, { once: true });
        timeout = setTimeout(cancel, 22_000);
      });
      let response: ContentScriptEmojiImageResponse | undefined;
      try {
        response = await Promise.race([
          deps.sendMessage(tabId, { type: "linuxdoFriends.extractEmojiImage", requestId, url }).catch(() => undefined),
          cancelled
        ]) as ContentScriptEmojiImageResponse | undefined;
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
      }
      if (signal.aborted) return direct;
      if (!response || response.requestId !== requestId) continue;
      if (!response.ok) {
        if (response.reason === "unavailable") continue;
        const reason = response.reason === "challenge" || response.reason === "rate_limited" || response.reason === "blocked" || response.reason === "invalid_response" ? response.reason : "network_error";
        return { ok: false, reason, message: response.error, retryAfterMs: response.retryAfterMs };
      }
      try {
        if (response.url !== url || !Number.isSafeInteger(response.byteLength) || response.byteLength <= 0 || response.byteLength > MAX_EMOJI_IMAGE_BYTES || typeof response.dataUrl !== "string" || response.dataUrl.length > MAX_EMOJI_IMAGE_BYTES * 4 / 3 + 100) throw new Error("invalid image payload");
        const prefix = `data:${response.contentType};base64,`;
        if (!response.dataUrl.startsWith(prefix)) throw new Error("invalid image payload");
        const bytes = Uint8Array.from(atob(response.dataUrl.slice(prefix.length)), (character) => character.charCodeAt(0));
        if (bytes.length !== response.byteLength) throw new Error("invalid image size");
        const result = await validateEmojiImageBlob(new Blob([bytes], { type: response.contentType }), response.contentType);
        return signal.aborted ? direct : result;
      } catch {
        return { ok: false, reason: "invalid_response", message: "页面返回的表情图片无效，继续使用旧缓存。" };
      }
    }
    return direct;
  };
}
