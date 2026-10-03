import type { AppState, AvatarCacheEntry, Username } from "../shared/types";
import { normalizeUsername } from "./friends";

const SUPPORTED_AVATAR_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const MAX_AVATAR_BYTES = 96_000;

export function normalizeAvatarUrl(value?: string): string | undefined {
  const input = typeof value === "string" ? value.trim() : "";
  if (!input) return undefined;
  if (!input.startsWith("/") && !/^https?:\/\//i.test(input)) return undefined;
  try {
    const url = new URL(input, "https://linux.do");
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function isDownloadableAvatarUrl(value: string): boolean {
  const normalized = normalizeAvatarUrl(value);
  if (!normalized) return false;
  const url = new URL(normalized);
  return url.origin === "https://linux.do" && !url.username && !url.password && (url.pathname.startsWith("/user_avatar/") || url.pathname.startsWith("/letter_avatar/"));
}

export function avatarSourceForUsername(state: AppState, usernameInput: Username, activityFallback?: string): string | undefined {
  const username = normalizeUsername(usernameInput);
  if (!username) return normalizeAvatarUrl(activityFallback);
  const profile = state.friendProfiles[username];
  const followed = state.followedUsers[username];
  const profileUrl = normalizeAvatarUrl(profile?.avatarUrl);
  const followedUrl = normalizeAvatarUrl(followed?.avatarUrl);
  if (profileUrl && followedUrl) {
    const profileTime = timestampValue(profile?.refreshedAt);
    const followedTime = timestampValue(followed?.updatedAt);
    return profileTime >= followedTime ? profileUrl : followedUrl;
  }
  return profileUrl ?? followedUrl ?? normalizeAvatarUrl(activityFallback);
}

export function isUsableAvatarCacheEntry(entry: AvatarCacheEntry | undefined): boolean {
  if (!entry || typeof entry !== "object") return false;
  if (typeof entry.contentType !== "string" || typeof entry.dataUrl !== "string" || typeof entry.byteLength !== "number") return false;
  const contentType = entry.contentType.split(";")[0]?.trim().toLowerCase();
  if (!SUPPORTED_AVATAR_MIME_TYPES.has(contentType)) return false;
  if (!Number.isSafeInteger(entry.byteLength) || entry.byteLength <= 0 || entry.byteLength > MAX_AVATAR_BYTES) return false;
  const expectedPrefix = `data:${contentType};base64,`;
  if (!entry.dataUrl.startsWith(expectedPrefix)) return false;
  const base64 = entry.dataUrl.slice(expectedPrefix.length);
  if (!base64 || /[^a-zA-Z0-9+/=]/.test(base64) || base64.length % 4 !== 0) return false;
  return decodedBase64Length(base64) === entry.byteLength && base64RoundTrips(base64);
}

export function avatarTargets(state: AppState, usernames?: Username[]): Array<{ username: Username; avatarUrl: string }> {
  const candidates = usernames?.length
    ? usernames
    : [...Object.keys(state.friends), ...Object.keys(state.followedUsers), ...Object.keys(state.friendProfiles)];
  const seen = new Set<Username>();
  const targets: Array<{ username: Username; avatarUrl: string }> = [];
  for (const input of candidates) {
    const username = normalizeUsername(input);
    if (!username || seen.has(username)) continue;
    seen.add(username);
    const avatarUrl = avatarSourceForUsername(state, username);
    if (avatarUrl && isDownloadableAvatarUrl(avatarUrl)) targets.push({ username, avatarUrl });
  }
  return targets;
}

export function preferredAvatarCacheEntry(state: AppState, usernameInput: Username, activityFallback?: string): AvatarCacheEntry | undefined {
  const username = normalizeUsername(usernameInput);
  if (!username) return undefined;
  const entry = state.avatarCache[username];
  if (!isUsableAvatarCacheEntry(entry)) return undefined;
  const sourceUrl = avatarSourceForUsername(state, username, activityFallback);
  const entryUrl = normalizeAvatarUrl(entry.sourceUrl);
  return sourceUrl && entryUrl === sourceUrl ? entry : undefined;
}

export function fallbackAvatarCacheEntry(state: AppState, usernameInput: Username): AvatarCacheEntry | undefined {
  const username = normalizeUsername(usernameInput);
  if (!username) return undefined;
  const entry = state.avatarCache[username];
  return isUsableAvatarCacheEntry(entry) ? entry : undefined;
}

function decodedBase64Length(value: string): number {
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  return Math.floor((value.length * 3) / 4) - padding;
}

function base64RoundTrips(value: string): boolean {
  try {
    return btoa(atob(value)) === value;
  } catch {
    return false;
  }
}

function timestampValue(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}
