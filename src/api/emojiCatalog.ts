import { classifyFetchResponse } from "./responseClassifier";
import type { ContentScriptEmojiResponse } from "../shared/types";

export async function fetchEmojiCatalog(fetchImpl: typeof fetch = fetch): Promise<ContentScriptEmojiResponse> {
  const requestedAt = new Date().toISOString();
  const stats = { requestCount: 1, requestAttemptedAts: [requestedAt] };
  try {
    const response = await fetchImpl("https://linux.do/emojis.json", {
      credentials: "include",
      cache: "no-cache",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000)
    });
    const retryAfter = response.headers.get("retry-after");
    const classified = await classifyFetchResponse(response);
    if (!classified.ok) {
      return { ok: false, reason: classified.reason, error: classified.message, retryAfterMs: retryAfterMilliseconds(retryAfter), ...stats };
    }
    return { ok: true, catalog: classified.json, ...stats };
  } catch {
    return { ok: false, reason: "network_error", error: "表情目录下载失败，继续使用已有缓存。", ...stats };
  }
}

export function retryAfterMilliseconds(value: string | null, now: number = Date.now()): number | undefined {
  const input = value?.trim();
  if (!input) return undefined;
  const maximumDelay = Math.max(0, 8_640_000_000_000_000 - now);
  // Retry-After uses nonnegative integer seconds or an HTTP date. Clamp only
  // at JavaScript's representable date boundary, including huge digit strings.
  if (/^\d+$/.test(input)) return Math.min(Number(input) * 1000, maximumDelay);
  if (!Number.isNaN(Number(input))) return undefined;
  const date = Date.parse(input);
  return Number.isFinite(date) ? Math.min(maximumDelay, Math.max(0, date - now)) : undefined;
}
