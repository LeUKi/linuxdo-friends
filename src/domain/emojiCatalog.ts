export const EMOJI_CATALOG_TTL_MS = 15 * 24 * 60 * 60 * 1000;
export const EMOJI_RETRY_DELAY_MS = 24 * 60 * 60 * 1000;

export interface EmojiCatalogEntry {
  name: string;
  url?: string;
  group: string;
}

export interface EmojiCatalogState {
  schemaVersion: 1;
  entries: EmojiCatalogEntry[];
  lastSuccessAt?: string;
  lastAttemptAt?: string;
  nextRetryAt?: string;
  rateLimitUntil?: string;
  lastError?: string;
  waitingForPage?: boolean;
}

export function emptyEmojiCatalog(): EmojiCatalogState {
  return { schemaVersion: 1, entries: [] };
}

export function parseEmojiCatalog(value: unknown): EmojiCatalogEntry[] {
  if (!isRecord(value)) throw new Error("表情目录不是有效的分组目录。");
  const entries = new Map<string, EmojiCatalogEntry>();
  for (const [group, items] of Object.entries(value)) {
    if (!Array.isArray(items)) throw new Error("表情目录的分组格式不正确。");
    for (const item of items) {
      if (!isRecord(item) || typeof item.name !== "string" || !item.name.trim()) {
        throw new Error("表情目录包含无效名称。");
      }
      const url = normalizeEmojiUrl(item.url);
      entries.set(item.name, { name: item.name, url, group });
    }
  }
  return [...entries.values()];
}

export function normalizeEmojiCatalog(value: unknown): EmojiCatalogState {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.entries)) return emptyEmojiCatalog();
  try {
    const groups: Record<string, unknown[]> = Object.create(null);
    for (const entry of value.entries) {
      if (!isRecord(entry)) throw new Error("表情缓存格式不正确。");
      const group = typeof entry.group === "string" ? entry.group : "";
      (groups[group] ??= []).push(entry);
    }
    const entries = parseEmojiCatalog(groups);
    return {
      schemaVersion: 1,
      entries,
      lastSuccessAt: timestamp(value.lastSuccessAt),
      lastAttemptAt: timestamp(value.lastAttemptAt),
      nextRetryAt: timestamp(value.nextRetryAt),
      rateLimitUntil: timestamp(value.rateLimitUntil),
      lastError: typeof value.lastError === "string" ? value.lastError : undefined,
      waitingForPage: value.waitingForPage === true
    };
  } catch {
    return emptyEmojiCatalog();
  }
}

export function emojiCatalogDueAt(state: EmojiCatalogState, now: number = Date.now()): number {
  const normalDue = state.lastSuccessAt ? Date.parse(state.lastSuccessAt) + EMOJI_CATALOG_TTL_MS : now;
  return Math.max(normalDue, state.nextRetryAt ? Date.parse(state.nextRetryAt) : 0);
}

export function normalizeEmojiUrl(value: unknown): string | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value !== "string") throw new Error("表情图片地址格式不正确。");
  const url = new URL(value, "https://linux.do");
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("表情图片地址不受支持。");
  return url.href;
}

function timestamp(value: unknown): string | undefined {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
