export interface EmojiImageRecord {
  url: string;
  blob: Blob;
  contentType: string;
  byteLength: number;
  cachedAt: string;
  names: string[];
}

export type EmojiImageInfo = Omit<EmojiImageRecord, "blob">;

export interface EmojiImageProgress {
  schemaVersion: 1;
  phase: "idle" | "catalog" | "scanning" | "downloading" | "paused" | "complete" | "partial" | "error";
  jobId?: string;
  bundled: number;
  total: number;
  processed: number;
  cached: number;
  reused: number;
  downloaded: number;
  failed: number;
  bytes: number;
  failures: { url: string; message: string }[];
  userPaused: boolean;
  pageRecoveryUsed?: boolean;
  pauseReason?: "user" | "cleared" | "challenge" | "rate_limited" | "network_error" | "storage";
  retryAt?: string;
  rateLimitUntil?: string;
  lastRequestStartedAt?: string;
  lastError?: string;
  updatedAt?: string;
  revision: number;
  cacheEpoch: number;
  clearedEpoch: number;
}

const phases: readonly EmojiImageProgress["phase"][] = ["idle", "catalog", "scanning", "downloading", "paused", "complete", "partial", "error"];
const pauseReasons: readonly NonNullable<EmojiImageProgress["pauseReason"]>[] = ["user", "cleared", "challenge", "rate_limited", "network_error", "storage"];

export function defaultEmojiImageProgress(): EmojiImageProgress {
  return { schemaVersion: 1, phase: "idle", bundled: 0, total: 0, processed: 0, cached: 0, reused: 0, downloaded: 0, failed: 0, bytes: 0, failures: [], userPaused: false, pageRecoveryUsed: false, revision: 0, cacheEpoch: 0, clearedEpoch: 0 };
}

export function normalizeEmojiImageProgress(value: unknown): EmojiImageProgress {
  if (!isRecord(value) || value.schemaVersion !== 1) return defaultEmojiImageProgress();
  const result = defaultEmojiImageProgress();
  if (phases.includes(value.phase as EmojiImageProgress["phase"])) result.phase = value.phase as EmojiImageProgress["phase"];
  for (const key of ["bundled", "total", "processed", "cached", "reused", "downloaded", "failed", "bytes", "revision", "cacheEpoch", "clearedEpoch"] as const) {
    const count = value[key];
    if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) result[key] = count;
  }
  if (value.clearedEpoch === undefined && value.pauseReason === "cleared") result.clearedEpoch = result.cacheEpoch;
  result.processed = Math.min(result.processed, result.total);
  result.jobId = nonEmptyString(value.jobId);
  result.userPaused = value.userPaused === true;
  result.pageRecoveryUsed = value.pageRecoveryUsed === true;
  if (pauseReasons.includes(value.pauseReason as NonNullable<EmojiImageProgress["pauseReason"]>)) result.pauseReason = value.pauseReason as EmojiImageProgress["pauseReason"];
  result.retryAt = validTimestamp(value.retryAt);
  result.rateLimitUntil = validTimestamp(value.rateLimitUntil);
  result.updatedAt = validTimestamp(value.updatedAt);
  result.lastRequestStartedAt = validTimestamp(value.lastRequestStartedAt);
  result.lastError = nonEmptyString(value.lastError);
  if (Array.isArray(value.failures)) {
    result.failures = value.failures.filter((item): item is { url: string; message: string } => isRecord(item) && typeof item.url === "string" && typeof item.message === "string")
      .map(({ url, message }) => ({ url, message }));
  }
  return result;
}

export function normalizeEmojiImageDownloadUrl(value: string): string {
  let url: URL;
  if (typeof value !== "string" || !value.trim()) throw new Error("表情图片地址格式不正确。");
  try { url = new URL(value, "https://linux.do"); }
  catch { throw new Error("表情图片地址格式不正确。"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
    (url.hostname !== "linux.do" && url.hostname !== "linuxdo-uploads.s3.ldstatic.com")) {
    throw new Error("只支持 linux.do 和 linuxdo-uploads.s3.ldstatic.com 的 HTTPS 表情图片。");
  }
  url.hash = "";
  return url.href;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function validTimestamp(value: unknown): string | undefined {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
