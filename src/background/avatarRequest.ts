import { MAX_AVATAR_IMAGE_BYTES, validateAvatarImageBlob } from "../api/avatarImage";
import { normalizeUsername } from "../domain/friends";
import type { ContentScriptAvatarResponse, Username } from "../shared/types";

export interface AvatarRequestTarget {
  username: Username;
  avatarUrl: string;
}

export const AVATAR_PAGE_RESPONSE_TIMEOUT_MS = 35_000;

interface AvatarRequesterDeps {
  candidateTabIds(): Promise<number[]>;
  sendMessage(tabId: number, command: { type: "linuxdoFriends.extractAvatar"; username: Username; avatarUrl: string; requestId: string } | { type: "linuxdoFriends.cancelAvatarRequest"; requestId: string }): Promise<unknown>;
  randomUUID?: () => string;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
}

export function createAvatarRequester(deps: AvatarRequesterDeps) {
  const setTimer = deps.setTimeout ?? setTimeout;
  const clearTimer = deps.clearTimeout ?? clearTimeout;
  const randomUUID = deps.randomUUID ?? (() => crypto.randomUUID());

  return async (target: AvatarRequestTarget, signal: AbortSignal): Promise<ContentScriptAvatarResponse | null> => {
    const username = normalizeUsername(target.username);
    const avatarUrl = target.avatarUrl;
    for (const tabId of await deps.candidateTabIds()) {
      if (signal.aborted) return null;
      const requestId = randomUUID();
      const response = await sendAvatarPageRequest({ deps, setTimer, clearTimer, tabId, target: { username, avatarUrl }, requestId, signal });
      if (signal.aborted) return null;
      if (!response) continue;
      return response;
    }
    return null;
  };
}

async function sendAvatarPageRequest(input: {
  deps: AvatarRequesterDeps;
  setTimer: typeof setTimeout;
  clearTimer: typeof clearTimeout;
  tabId: number;
  target: AvatarRequestTarget;
  requestId: string;
  signal: AbortSignal;
}): Promise<ContentScriptAvatarResponse | null> {
  const { deps, setTimer, clearTimer, tabId, target, requestId, signal } = input;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abortHandler: (() => void) | undefined;
  const cancel = () => {
    void deps.sendMessage(tabId, { type: "linuxdoFriends.cancelAvatarRequest", requestId }).catch(() => undefined);
  };
  try {
    const timeoutPromise = new Promise<ContentScriptAvatarResponse>((resolve) => {
      timeout = setTimer(() => {
        cancel();
        resolve({ ok: false, requestId, reason: "timeout", error: "页面头像请求超过 35 秒未响应，请刷新 linux.do 页面后重试。", requestCount: 0, requestAttemptedAts: [], cancellationSupported: false });
      }, AVATAR_PAGE_RESPONSE_TIMEOUT_MS);
    });
    const aborted = new Promise<null>((resolve) => {
      abortHandler = () => { cancel(); resolve(null); };
      signal.addEventListener("abort", abortHandler, { once: true });
    });
    const sent = deps.sendMessage(tabId, {
      type: "linuxdoFriends.extractAvatar",
      username: target.username,
      avatarUrl: target.avatarUrl,
      requestId
    }).then(async (raw): Promise<ContentScriptAvatarResponse | undefined> => {
      const response = coerceAvatarResponse(raw, requestId);
      if (!response?.ok) return response;
      return validateAvatarResponse(target, response);
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "";
      if (/Receiving end does not exist|Could not establish connection/i.test(message)) return undefined;
      return { ok: false, requestId, reason: "network_error", error: "页面头像通信中断，请刷新 linux.do 页面后重试。", requestCount: 0, requestAttemptedAts: [] };
    });
    const response = await Promise.race([sent, timeoutPromise, aborted]);
    if (!response || typeof response !== "object") return null;
    const avatarResponse = response as ContentScriptAvatarResponse;
    if ("requestId" in avatarResponse && avatarResponse.requestId && avatarResponse.requestId !== requestId) return null;
    return avatarResponse;
  } finally {
    if (timeout) clearTimer(timeout);
    if (abortHandler) signal.removeEventListener("abort", abortHandler);
  }
}

function coerceAvatarResponse(value: unknown, requestId: string): ContentScriptAvatarResponse | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object") return { ok: false, requestId, reason: "invalid_response", error: "页面返回的头像响应无效。" };
  const response = value as Partial<ContentScriptAvatarResponse>;
  if (response.requestId !== undefined && response.requestId !== requestId) return { ok: false, requestId, reason: "invalid_response", error: "页面头像响应编号不匹配。" };
  if (response.ok === true) {
    return typeof response.username === "string" &&
      typeof response.sourceUrl === "string" &&
      typeof response.dataUrl === "string" &&
      typeof response.contentType === "string" &&
      typeof response.byteLength === "number"
      ? response as ContentScriptAvatarResponse
      : { ok: false, requestId, reason: "invalid_response", error: "页面返回的头像响应无效。" };
  }
  if (response.ok === false && isAvatarFailureReason(response.reason) && typeof response.error === "string") {
    return response as ContentScriptAvatarResponse;
  }
  return { ok: false, requestId, reason: "invalid_response", error: "页面返回的头像响应无效。" };
}

function isAvatarFailureReason(value: unknown): value is Extract<ContentScriptAvatarResponse, { ok: false }>["reason"] {
  return value === "challenge" || value === "rate_limited" || value === "network_error" || value === "invalid_response" ||
    value === "blocked" || value === "unavailable" || value === "timeout" || value === "cancelled";
}

async function validateAvatarResponse(target: AvatarRequestTarget, response: Extract<ContentScriptAvatarResponse, { ok: true }>): Promise<ContentScriptAvatarResponse> {
  try {
    if (normalizeUsername(response.username) !== normalizeUsername(target.username) || response.sourceUrl !== target.avatarUrl) throw new Error("mismatch");
    if (!Number.isSafeInteger(response.byteLength) || response.byteLength <= 0 || response.byteLength > MAX_AVATAR_IMAGE_BYTES) throw new Error("size");
    const prefix = `data:${response.contentType};base64,`;
    if (!response.dataUrl.startsWith(prefix) || response.dataUrl.length > MAX_AVATAR_IMAGE_BYTES * 4 / 3 + 100) throw new Error("payload");
    const bytes = Uint8Array.from(atob(response.dataUrl.slice(prefix.length)), (character) => character.charCodeAt(0));
    if (bytes.length !== response.byteLength) throw new Error("bytes");
    const result = await validateAvatarImageBlob(new Blob([bytes], { type: response.contentType }), response.contentType);
    if (!result.ok) return { ok: false, reason: result.reason, error: result.message, requestCount: response.requestCount, requestAttemptedAts: response.requestAttemptedAts };
    return {
      ok: true,
      username: normalizeUsername(response.username),
      sourceUrl: response.sourceUrl,
      dataUrl: response.dataUrl,
      contentType: result.contentType,
      byteLength: result.byteLength,
      requestCount: response.requestCount,
      requestAttemptedAts: response.requestAttemptedAts
    };
  } catch {
    return { ok: false, reason: "invalid_response", error: "页面返回的头像图片无效，继续使用旧缓存。", requestCount: response.requestCount, requestAttemptedAts: response.requestAttemptedAts };
  }
}
