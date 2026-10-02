import { describe, expect, it } from "vitest";
import { defaultEmojiImageProgress, normalizeEmojiImageDownloadUrl, normalizeEmojiImageProgress } from "./emojiImages";

describe("emoji image download URLs", () => {
  it("normalizes both allowed origins and keeps signed query parameters", () => {
    expect(normalizeEmojiImageDownloadUrl("/images/emoji/a.png?version=2#preview")).toBe("https://linux.do/images/emoji/a.png?version=2");
    expect(normalizeEmojiImageDownloadUrl("https://LINUX.DO:443/a.png?x=1&signature=abc%2Fdef")).toBe("https://linux.do/a.png?x=1&signature=abc%2Fdef");
    expect(normalizeEmojiImageDownloadUrl("https://linuxdo-uploads.s3.ldstatic.com/original/1X/a.gif")).toBe("https://linuxdo-uploads.s3.ldstatic.com/original/1X/a.gif");
  });

  it.each(["", " ", "http://linux.do/a.png", "https://linux.do:8443/a.png", "https://user:pass@linux.do/a.png", "https://evil.example/a.png", "https://linux.do.evil.example/a.png", "https://sub.linux.do/a.png", "https://linux.do./a.png", "https://ldstatic.com/a.png", "javascript:alert(1)", "data:image/png;base64,abc", "file:///a.png", "https://linux.do\\@evil.example/a.png"])('rejects URL outside the fixed image hosts: %s', (url) => {
    if (url.includes("\\@")) {
      // A backslash is a slash in URL parsing; the resulting host is still linux.do.
      expect(new URL(normalizeEmojiImageDownloadUrl(url)).hostname).toBe("linux.do");
    } else {
      expect(() => normalizeEmojiImageDownloadUrl(url)).toThrow();
    }
  });
});

describe("emoji image progress normalization", () => {
  it("returns independent empty state values", () => {
    const first = defaultEmojiImageProgress();
    const second = defaultEmojiImageProgress();
    first.failures.push({ url: "a", message: "failed" });
    expect(second.failures).toEqual([]);
    expect(second).toMatchObject({ phase: "idle", total: 0, bytes: 0, userPaused: false, pageRecoveryUsed: false, revision: 0, cacheEpoch: 0 });
  });

  it.each([null, undefined, [], {}, { schemaVersion: 2 }])("does not accept an unknown progress format: %j", (value) => {
    expect(normalizeEmojiImageProgress(value)).toEqual(defaultEmojiImageProgress());
  });

  it("preserves resumable progress and the consumed page recovery flag", () => {
    const progress = { ...defaultEmojiImageProgress(), phase: "paused" as const, jobId: "job-42", total: 12, processed: 5, cached: 4, reused: 3, downloaded: 1, failed: 1, bytes: 16384, failures: [{ url: "https://linux.do/a.png", message: "CF" }], userPaused: true, pageRecoveryUsed: true, pauseReason: "challenge" as const, retryAt: "2026-09-30T00:00:00.000Z", rateLimitUntil: "2026-09-30T01:00:00.000Z", lastError: "CF", updatedAt: "2026-09-29T00:00:00.000Z", revision: 7, cacheEpoch: 3 };
    expect(normalizeEmojiImageProgress(progress)).toEqual(progress);
  });

  it("upgrades previous progress with zero bundled assets and preserves a valid HTTP start timestamp", () => {
    const old = normalizeEmojiImageProgress({ schemaVersion: 1, phase: "paused", total: 5, processed: 2, userPaused: true, lastRequestStartedAt: "2026-09-29T00:00:00.000Z" });
    expect(old).toMatchObject({ bundled: 0, total: 5, processed: 2, userPaused: true, lastRequestStartedAt: "2026-09-29T00:00:00.000Z" });
    expect(normalizeEmojiImageProgress({ ...old, bundled: -1, lastRequestStartedAt: "invalid" })).toMatchObject({ bundled: 0, lastRequestStartedAt: undefined });
  });

  it("migrates old cleared progress without treating every task epoch as a file deletion", () => {
    expect(normalizeEmojiImageProgress({ schemaVersion: 1, cacheEpoch: 7, pauseReason: "cleared" }).clearedEpoch).toBe(7);
    expect(normalizeEmojiImageProgress({ schemaVersion: 1, cacheEpoch: 7, pauseReason: "user" }).clearedEpoch).toBe(0);
    expect(normalizeEmojiImageProgress({ schemaVersion: 1, cacheEpoch: 7, phase: "downloading" }).clearedEpoch).toBe(0);
    expect(normalizeEmojiImageProgress({ schemaVersion: 1, cacheEpoch: 9, clearedEpoch: 4 }).clearedEpoch).toBe(4);
  });

  it("drops invalid counts, timestamps, flags, and malformed failure rows", () => {
    const result = normalizeEmojiImageProgress({ schemaVersion: 1, phase: "unknown", total: 5, processed: 12, bytes: Infinity, cached: -1, reused: 1.5, downloaded: "2", failed: NaN, revision: Number.MAX_SAFE_INTEGER + 1, cacheEpoch: -2, userPaused: "true", pageRecoveryUsed: 1, pauseReason: "unknown", retryAt: "invalid", rateLimitUntil: 123, updatedAt: "invalid", failures: [null, { url: 1, message: "no" }, { url: "a", message: "valid", extra: true }] });
    expect(result).toMatchObject({ phase: "idle", total: 5, processed: 5, bytes: 0, cached: 0, reused: 0, downloaded: 0, failed: 0, revision: 0, cacheEpoch: 0, userPaused: false, pageRecoveryUsed: false, failures: [{ url: "a", message: "valid" }] });
    expect(result.pauseReason).toBeUndefined();
    expect(result.retryAt).toBeUndefined();
    expect(result.rateLimitUntil).toBeUndefined();
  });
});
