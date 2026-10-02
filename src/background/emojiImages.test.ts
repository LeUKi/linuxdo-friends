import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmojiCatalogState } from "../domain/emojiCatalog";
import { defaultEmojiImageProgress, type EmojiImageProgress, type EmojiImageRecord } from "../domain/emojiImages";
import type { EmojiImageStore } from "../storage/emojiImageStorage";
import type { EmojiImageFetchResult } from "../api/emojiImages";
import { createEmojiImageService } from "./emojiImages";

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse("2026-09-29T00:00:00.000Z");
const url = (name: string) => `https://linux.do/images/${name}.png?v=15`;
const entry = (name: string, source = url(name)) => ({ name, url: source, group: "test" });
function success(): EmojiImageFetchResult {
  const blob = new Blob(["png"], { type: "image/png" });
  return { ok: true, blob, contentType: blob.type, byteLength: blob.size };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => { resolve = accept; });
  return { promise, resolve };
}
function memoryStore() {
  let epoch = 0;
  const records = new Map<string, EmojiImageRecord>();
  const bytes = () => [...records.values()].reduce((total, record) => total + record.byteLength, 0);
  const store: EmojiImageStore = {
    beginBatch: vi.fn(async () => ++epoch),
    inventory: vi.fn(async () => ({ images: [...records.values()].map(({ blob: _blob, ...record }) => record), bytes: bytes(), epoch })),
    get: vi.fn(async ({ name, url: source }) => (source ? records.get(source) : undefined) ?? [...records.values()].find((record) => record.names.includes(name))),
    put: vi.fn(async (record, expected) => {
      if (expected !== epoch) return { stored: false, bytes: bytes() };
      for (const [source, previous] of records) if (source !== record.url) records.set(source, { ...previous, names: previous.names.filter((name) => !record.names.includes(name)) });
      records.set(record.url, record);
      return { stored: true, bytes: bytes() };
    }),
    link: vi.fn(async (source, names, expected) => {
      const previous = records.get(source);
      if (expected !== epoch || !previous) return false;
      for (const [otherSource, other] of records) if (otherSource !== source) records.set(otherSource, { ...other, names: other.names.filter((name) => !names.includes(name)) });
      records.set(source, { ...previous, names: [...new Set([...previous.names, ...names])] });
      return true;
    }),
    clear: vi.fn(async () => { records.clear(); return ++epoch; }),
    prune: vi.fn(async (keepUrls, expected) => {
      if (expected !== epoch) return false;
      const keep = new Set(keepUrls);
      for (const [source, record] of records) if (!record.names.length && !keep.has(source)) records.delete(source);
      return true;
    })
  };
  return { store, records };
}
function harness(entries: EmojiCatalogState["entries"] = [entry("a"), entry("b"), entry("c")]) {
  const memory = memoryStore();
  let catalog: EmojiCatalogState = { schemaVersion: 1, entries, lastSuccessAt: new Date(START).toISOString() };
  let persisted = defaultEmojiImageProgress();
  const requests: Array<{ url: string; signal: AbortSignal; startedAt: number; resolve: (value: EmojiImageFetchResult) => void }> = [];
  const saveProgress = vi.fn(async (next: EmojiImageProgress) => { persisted = structuredClone(next); });
  const deps = {
    catalog: vi.fn(async () => catalog),
    isBundled: vi.fn((_source: string) => false),
    loadProgress: vi.fn(async () => persisted),
    saveProgress,
    store: memory.store,
    fetchImage: vi.fn((source: string, signal: AbortSignal, _beforeFallbackRequest?: () => Promise<boolean>) => {
      const request = deferred<EmojiImageFetchResult>();
      requests.push({ url: source, signal, startedAt: Date.now(), resolve: request.resolve });
      return request.promise;
    }),
    schedule: vi.fn(async (_when: number) => undefined),
    cancelSchedule: vi.fn(async () => undefined),
    now: () => Date.now()
  };
  return {
    ...memory, deps, requests,
    service: createEmojiImageService(deps),
    persisted: () => persisted,
    setTime: (value: number) => { vi.setSystemTime(value); },
    setCatalog: (value: EmojiCatalogState) => { catalog = value; },
    setProgress: (value: EmojiImageProgress) => { persisted = value; }
  };
}
async function until(condition: () => boolean | Promise<boolean>) {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (await condition()) return;
    await Promise.resolve();
  }
  throw new Error("Expected asynchronous image state was not reached");
}
async function phase(service: ReturnType<typeof createEmojiImageService>, expected: EmojiImageProgress["phase"]) {
  await until(async () => (await service.get()).phase === expected);
  return service.get();
}
async function tick() { for (let index = 0; index < 40; index += 1) await Promise.resolve(); }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(START); });
afterEach(() => vi.useRealTimers());
async function advance(ms = 2_000) { await vi.advanceTimersByTimeAsync(ms); await tick(); }

describe("emoji image background service", () => {
  it("retains the byte count of downloaded history after the current directory becomes fully bundled", async () => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve(success());
    await phase(h.service, "complete");
    h.deps.isBundled.mockImplementation((source) => source === url("baseline"));
    h.setCatalog({ schemaVersion: 1, entries: [entry("baseline")], lastSuccessAt: new Date(START).toISOString() });
    expect(await h.service.start()).toMatchObject({ phase: "complete", bundled: 1, total: 0, bytes: 3 });
    expect(h.requests).toHaveLength(1);
  });
  it("deduplicates full URLs and starts one request at a time at least two seconds apart", async () => {
    const h = harness([entry("a"), entry("alias", url("a")), entry("b"), entry("c"), { name: "no-image", group: "test" }]);
    expect(await h.service.start()).toMatchObject({ phase: "scanning", total: 3 });
    await until(() => h.requests.length === 1);
    await Promise.all([h.service.start(), h.service.start()]);
    await advance(1_999);
    h.requests[0].resolve(success());
    await tick();
    expect(h.requests).toHaveLength(1);
    await advance(1);
    expect(h.requests).toHaveLength(2);
    h.requests[1].resolve(success());
    await tick();
    await advance(1_999);
    expect(h.requests).toHaveLength(2);
    await advance(1);
    h.requests[2].resolve(success());
    expect(await phase(h.service, "complete")).toMatchObject({ total: 3, processed: 3, cached: 3, downloaded: 3, reused: 0, bytes: 9 });
    expect(h.requests.map((request) => request.startedAt)).toEqual([START, START + 2_000, START + 4_000]);
    expect(h.records.get(url("a"))?.names).toEqual(["a", "alias"]);
  });

  it("uses bundled assets without opening image storage or issuing any download", async () => {
    const h = harness([entry("a"), entry("alias", url("a")), entry("b")]);
    h.deps.isBundled.mockReturnValue(true);
    h.setCatalog({ schemaVersion: 1, entries: [entry("a"), entry("alias", url("a")), entry("b")] });
    vi.mocked(h.store.beginBatch).mockRejectedValue(new Error("IDB unavailable"));
    vi.mocked(h.store.inventory).mockRejectedValue(new Error("IDB unavailable"));
    expect(await h.service.start()).toMatchObject({ phase: "complete", bundled: 2, total: 0, processed: 0, cached: 0, downloaded: 0, bytes: 0 });
    expect(h.store.beginBatch).not.toHaveBeenCalled();
    expect(h.store.inventory).not.toHaveBeenCalled();
    expect(h.deps.fetchImage).not.toHaveBeenCalled();
    expect(h.deps.schedule).not.toHaveBeenCalled();
  });

  it("excludes bundled files from dynamic counters and byte usage even when old copies remain in IDB", async () => {
    const h = harness([entry("a"), entry("b")]);
    h.deps.isBundled.mockImplementation((source) => source === url("a"));
    h.records.set(url("a"), { url: url("a"), names: ["a"], blob: new Blob(["x".repeat(100)]), contentType: "image/png", byteLength: 100, cachedAt: new Date(START).toISOString() });
    expect(await h.service.start()).toMatchObject({ bundled: 1, total: 1 });
    await until(() => h.requests.length === 1);
    expect(h.requests[0].url).toBe(url("b"));
    h.requests[0].resolve(success());
    expect(await phase(h.service, "complete")).toMatchObject({ bundled: 1, total: 1, processed: 1, cached: 1, downloaded: 1, reused: 0, bytes: 3 });
    const cleared = await h.service.clear();
    expect(cleared).toMatchObject({ bundled: 1, total: 0, cached: 0, userPaused: true });
  });

  it.each([true, false])("upgrades old progress to bundled counts while preserving userPaused=%s", async (userPaused) => {
    const h = harness([entry("a"), entry("b")]);
    h.deps.isBundled.mockReturnValue(true);
    h.setProgress({ ...defaultEmojiImageProgress(), phase: userPaused ? "paused" : "downloading", pauseReason: userPaused ? "user" : undefined, userPaused, total: 2366, processed: 10, cached: 10, bytes: 1000 });
    await h.service.reconcile();
    expect(await h.service.get()).toMatchObject({ phase: userPaused ? "paused" : "complete", userPaused, bundled: 2, total: 0, processed: 0, cached: 0, bytes: 0 });
    expect(h.requests).toHaveLength(0);
    expect(h.store.inventory).toHaveBeenCalledTimes(1);
    expect(h.store.beginBatch).not.toHaveBeenCalled();
  });

  it("prioritizes only pending current-catalog URLs, including while waiting for the next rate slot", async () => {
    const h = harness([entry("a"), entry("b"), entry("c"), entry("d")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    await h.service.prioritize([url("c"), url("c"), url("outside"), "https://evil.example/a.png"]);
    h.requests[0].resolve(success());
    await tick();
    await h.service.prioritize([url("d")]);
    await advance();
    expect(h.requests[1].url).toBe(url("d"));
    h.requests[1].resolve(success());
    await advance();
    expect(h.requests[2].url).toBe(url("c"));
    h.requests[2].resolve(success());
    await advance();
    expect(h.requests[3].url).toBe(url("b"));
    h.requests[3].resolve(success());
    await phase(h.service, "complete");
    expect(new Set(h.requests.map((request) => request.url)).size).toBe(4);
  });

  it("keeps a full catalog version change serial while moving a visible tail item ahead", async () => {
    const entries = Array.from({ length: 2366 }, (_, index) => entry(`emoji-${index}`, `${url(`emoji-${index}`)}&updated=1`));
    const h = harness(entries);
    expect(await h.service.start()).toMatchObject({ total: 2366, bundled: 0, phase: "scanning" });
    await until(() => h.requests.length === 1);
    await h.service.prioritize([entries.at(-1)!.url]);
    await advance(10_000);
    expect(h.requests).toHaveLength(1);
    h.requests[0].resolve(success());
    await until(() => h.requests.length === 2);
    expect(h.requests[1].url).toBe(entries.at(-1)!.url);
    h.requests[1].resolve(success());
    await tick();
    await advance(1_999);
    expect(h.requests).toHaveLength(2);
    await advance(1);
    expect(h.requests).toHaveLength(3);
    expect(h.requests[2].url).toBe(entries[1].url);
    await h.service.pause();
    h.requests[2].resolve(success());
    await tick();
    expect(await h.service.get()).toMatchObject({ phase: "paused", total: 2366, cached: 2, processed: 2, userPaused: true });
    expect(h.records.has(entries[1].url)).toBe(false);
  });

  it("does not start a request when visible URLs are prioritized during user pause or server cooldown", async () => {
    const h = harness([entry("a")]);
    await h.service.pause();
    await h.service.prioritize([url("a")]);
    await advance(5_000);
    expect(h.requests).toHaveLength(0);
    await h.service.start({ manual: true });
    await until(() => h.requests.length === 1);
    h.requests[0].resolve({ ok: false, reason: "rate_limited", message: "wait", retryAfterMs: DAY });
    await phase(h.service, "paused");
    await h.service.prioritize([url("a")]);
    await advance(5_000);
    expect(h.requests).toHaveLength(1);
  });

  it("retains the request timestamp through clear and reset so immediate restarts cannot burst", async () => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    const first = h.persisted().lastRequestStartedAt;
    expect(await h.service.clear()).toMatchObject({ lastRequestStartedAt: first });
    await h.service.start({ manual: true });
    await advance(1_999);
    expect(h.requests).toHaveLength(1);
    await advance(1);
    expect(h.requests).toHaveLength(2);
    await h.service.reset();
    expect((await h.service.get()).lastRequestStartedAt).toBe(new Date(START + 2_000).toISOString());
    await h.service.start({ manual: true });
    await advance(1_999);
    expect(h.requests).toHaveLength(2);
    await advance(1);
    h.requests.forEach((request) => request.resolve(success()));
    await phase(h.service, "complete");
    expect(h.requests.map((request) => request.startedAt)).toEqual([START, START + 2_000, START + 4_000]);
  });

  it("waits after an interrupted worker even if the previous request timestamp was not saved", async () => {
    const h = harness([entry("a")]);
    h.setProgress({ ...defaultEmojiImageProgress(), phase: "downloading", total: 1 });
    await h.service.start();
    await advance(1_999);
    expect(h.requests).toHaveLength(0);
    await advance(1);
    expect(h.requests[0].startedAt).toBe(START + 2_000);
    h.requests[0].resolve(success());
    await phase(h.service, "complete");
  });

  it("uses the same persisted request interval for a page fallback", async () => {
    const h = harness([entry("a")]);
    const starts: number[] = [];
    h.deps.fetchImage.mockImplementation(async (_source, _signal, beforeFallback) => {
      starts.push(Date.now());
      if (await beforeFallback!()) starts.push(Date.now());
      return success();
    });
    await h.service.start();
    await until(() => starts.length === 1);
    await advance(1_999);
    expect(starts).toHaveLength(1);
    await advance(1);
    expect(starts).toEqual([START, START + 2_000]);
    expect(await phase(h.service, "complete")).toMatchObject({ lastRequestStartedAt: new Date(START + 2_000).toISOString() });
  });

  it("cancels a queued page fallback when the user pauses", async () => {
    const h = harness([entry("a")]);
    const pageFetch = vi.fn();
    h.deps.fetchImage.mockImplementation(async (_source, _signal, beforeFallback) => {
      if (await beforeFallback!()) pageFetch();
      return { ok: false, reason: "network_error", message: "cancelled" };
    });
    await h.service.start();
    await until(() => h.deps.fetchImage.mock.calls.length === 1);
    await h.service.pause();
    await advance(5_000);
    expect(pageFetch).not.toHaveBeenCalled();
    expect(await h.service.get()).toMatchObject({ phase: "paused", pauseReason: "user" });
  });

  it("reuses committed images and reconstructs missing work after a worker restart", async () => {
    const h = harness([entry("a"), entry("alias", url("a")), entry("b")]);
    h.records.set(url("a"), { url: url("a"), names: ["a"], blob: new Blob(["old"]), contentType: "image/png", byteLength: 3, cachedAt: new Date(START).toISOString() });
    h.setProgress({ ...defaultEmojiImageProgress(), phase: "downloading", total: 2, processed: 1 });
    await h.service.reconcile();
    await advance();
    await until(() => h.requests.length === 1);
    expect(h.requests[0].url).toBe(url("b"));
    expect(h.records.get(url("a"))?.names).toContain("alias");
    h.requests[0].resolve(success());
    expect(await phase(h.service, "complete")).toMatchObject({ reused: 1, downloaded: 1, cached: 2, bytes: 6 });
    const restarted = createEmojiImageService(h.deps);
    await restarted.reconcile();
    expect(await phase(restarted, "complete")).toMatchObject({ reused: 2, downloaded: 0, cached: 2 });
    expect(h.requests).toHaveLength(1);
  });

  it("pauses immediately, ignores late responses, and only resumes user-paused work manually", async () => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    expect(await h.service.pause()).toMatchObject({ phase: "paused", userPaused: true, pauseReason: "user" });
    expect(h.requests[0].signal.aborted).toBe(true);
    h.requests[0].resolve(success());
    await tick();
    expect(h.records.size).toBe(0);
    const restarted = createEmojiImageService(h.deps);
    await restarted.reconcile();
    await restarted.start({ pageReady: true });
    expect(h.requests).toHaveLength(1);
    await restarted.start({ manual: true });
    await advance();
    expect(h.requests).toHaveLength(2);
    h.requests[1].resolve(success());
    expect(await phase(restarted, "complete")).toMatchObject({ cached: 1, userPaused: false });
  });

  it("clears and resets without waiting for non-abortable requests and prevents old files from returning", async () => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    expect(await h.service.clear()).toMatchObject({ userPaused: true, pauseReason: "cleared", bytes: 0, cached: 0 });
    h.requests[0].resolve(success());
    await tick();
    expect(h.records.size).toBe(0);
    await h.service.start();
    expect(h.requests).toHaveLength(1);
    await h.service.start({ manual: true });
    await advance();
    await until(() => h.requests.length === 2);
    await h.service.reset();
    h.requests[1].resolve(success());
    await tick();
    expect(await h.service.get()).toMatchObject({ phase: "idle", userPaused: false, cached: 0, bytes: 0 });
    expect(h.records.size).toBe(0);
  });

  it("clears the image-cleared notice when a manually restarted batch completes", async () => {
    const h = harness([entry("a")]);
    expect(await h.service.clear()).toMatchObject({ pauseReason: "cleared", userPaused: true });
    await h.service.start({ manual: true });
    await until(() => h.requests.length === 1);
    expect((await h.service.get()).pauseReason).toBeUndefined();
    h.requests[0].resolve(success());
    const complete = await phase(h.service, "complete");
    expect(complete).toMatchObject({ cached: 1, userPaused: false });
    expect(complete.pauseReason).toBeUndefined();
    expect(complete.retryAt).toBeUndefined();
    expect(complete.lastError).toBeUndefined();
  });

  it.each(["user", "challenge"] as const)("clears stale optional status after resuming a %s pause", async (reason) => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    if (reason === "user") await h.service.pause();
    else {
      h.requests[0].resolve({ ok: false, reason: "challenge", message: "old challenge" });
      await phase(h.service, "paused");
    }
    await h.service.start({ manual: true });
    await advance();
    await until(() => h.requests.length === 2);
    h.requests[0].resolve(success());
    h.requests[1].resolve(success());
    const complete = await phase(h.service, "complete");
    expect(complete.pauseReason).toBeUndefined();
    expect(complete.retryAt).toBeUndefined();
    expect(complete.rateLimitUntil).toBeUndefined();
    expect(complete.lastError).toBeUndefined();
    expect(complete.userPaused).toBe(false);
  });

  it("only preserves the server cooldown when clearing and removes every optional status on reset", async () => {
    const h = harness([entry("a")]);
    const deadline = new Date(START + DAY).toISOString();
    h.setProgress({ ...defaultEmojiImageProgress(), phase: "paused", pauseReason: "rate_limited", jobId: "old-job", lastError: "old error", retryAt: deadline, rateLimitUntil: deadline, userPaused: true, pageRecoveryUsed: true });
    const cleared = await h.service.clear();
    expect(cleared).toMatchObject({ pauseReason: "cleared", rateLimitUntil: deadline, userPaused: true, pageRecoveryUsed: false });
    expect(cleared.jobId).toBeUndefined();
    expect(cleared.lastError).toBeUndefined();
    expect(cleared.retryAt).toBeUndefined();
    await h.service.reset();
    const reset = await h.service.get();
    expect(reset).toMatchObject({ phase: "idle", userPaused: false, pageRecoveryUsed: false });
    for (const key of ["jobId", "pauseReason", "retryAt", "rateLimitUntil", "lastError"] as const) expect(reset[key]).toBeUndefined();
  });

  it("advances the cleared epoch only after deleting files and preserves it across ordinary task generations", async () => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    const started = await h.service.get();
    expect(started.cacheEpoch).toBeGreaterThan(0);
    expect(started.clearedEpoch).toBe(0);
    const paused = await h.service.pause();
    expect(paused.cacheEpoch).toBeGreaterThan(started.cacheEpoch);
    expect(paused.clearedEpoch).toBe(0);
    const cleared = await h.service.clear();
    expect(cleared.clearedEpoch).toBe(cleared.cacheEpoch);
    await h.service.start({ manual: true });
    const restarted = await h.service.get();
    expect(restarted.cacheEpoch).toBeGreaterThan(cleared.cacheEpoch);
    expect(restarted.clearedEpoch).toBe(cleared.clearedEpoch);
    await h.service.reset();
    const reset = await h.service.get();
    expect(reset.clearedEpoch).toBe(reset.cacheEpoch);
    expect(reset.clearedEpoch).toBeGreaterThan(cleared.clearedEpoch);
    h.requests[0].resolve(success());
    await advance(5_000);
    expect((await h.service.get()).clearedEpoch).toBe(reset.clearedEpoch);
    expect(h.records.size).toBe(0);
  });

  it("does not advance the cleared epoch when deletion fails", async () => {
    const h = harness([entry("a")]);
    await h.service.clear();
    const before = await h.service.get();
    vi.mocked(h.store.clear).mockRejectedValue(new Error("delete failed"));
    expect(await h.service.clear()).toMatchObject({ pauseReason: "storage", clearedEpoch: before.clearedEpoch });
    await expect(h.service.reset()).rejects.toThrow("delete failed");
    expect((await h.service.get()).clearedEpoch).toBe(before.clearedEpoch);
  });

  it("revokes an already-started store write before clearing", async () => {
    const h = harness([entry("a")]);
    const originalPut = h.store.put;
    const writeGate = deferred<void>();
    h.store.put = vi.fn(async (record, epoch) => { await writeGate.promise; return originalPut(record, epoch); });
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve(success());
    await until(() => vi.mocked(h.store.put).mock.calls.length === 1);
    await h.service.clear();
    writeGate.resolve();
    await tick();
    expect(h.records.size).toBe(0);
    expect(await h.service.get()).toMatchObject({ userPaused: true, cached: 0 });
  });

  it("continues past invalid URLs and invalid image bodies, then retries only missing targets", async () => {
    const h = harness([entry("bad-host", "https://other.example/image.png"), entry("a"), entry("b"), entry("c")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve({ ok: false, reason: "invalid_response", message: "not an image" });
    await advance();
    h.requests[1].resolve(success());
    await advance();
    h.requests[2].resolve(success());
    expect(await phase(h.service, "partial")).toMatchObject({ total: 4, processed: 4, cached: 2, failed: 2, retryAt: new Date(START + 4_000 + DAY).toISOString() });
    await h.service.start();
    await phase(h.service, "partial");
    expect(h.requests).toHaveLength(3);
    await h.service.start({ manual: true, retryFailed: true });
    await advance();
    expect(h.requests[3].url).toBe(url("a"));
    h.requests[3].resolve(success());
    expect(await phase(h.service, "partial")).toMatchObject({ reused: 2, downloaded: 1, cached: 3, failed: 1 });
  });

  it("starts a fresh 24-hour backoff when a changed catalog introduces a new failed target", async () => {
    const h = harness([entry("old-bad")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve({ ok: false, reason: "invalid_response", message: "old invalid image" });
    await phase(h.service, "partial");
    h.setTime(START + DAY - 1_000);
    h.setCatalog({ schemaVersion: 1, entries: [entry("old-bad"), entry("new-bad")], lastSuccessAt: new Date(START + DAY - 1_000).toISOString() });
    await h.service.start();
    await advance();
    await until(() => h.requests.length === 2);
    expect(h.requests[1].url).toBe(url("new-bad"));
    h.requests[1].resolve({ ok: false, reason: "invalid_response", message: "new invalid image" });
    expect(await phase(h.service, "partial")).toMatchObject({ failed: 2, retryAt: new Date(START + 2 * DAY + 1_000).toISOString() });
  });

  it.each(["network_error", "blocked"] as const)("pauses the batch on %s without issuing the next queued request", async (reason) => {
    const h = harness();
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve({ ok: false, reason, message: "offline" });
    expect(await phase(h.service, "paused")).toMatchObject({ pauseReason: "network_error", failed: 1, retryAt: new Date(START + DAY).toISOString() });
    await h.service.start();
    await advance(10_000);
    expect(h.requests).toHaveLength(1);
    expect(h.records.size).toBe(0);
  });

  it("persists the one-time challenge recovery allowance across restarts", async () => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve({ ok: false, reason: "challenge", message: "challenge" });
    expect(await phase(h.service, "paused")).toMatchObject({ pageRecoveryUsed: false });
    await h.service.start({ pageReady: true });
    await advance();
    await until(() => h.requests.length === 2);
    expect(h.persisted().pageRecoveryUsed).toBe(true);
    h.requests[1].resolve({ ok: false, reason: "challenge", message: "still challenged" });
    await phase(h.service, "paused");
    const restarted = createEmojiImageService(h.deps);
    await restarted.start({ pageReady: true });
    expect(h.requests).toHaveLength(2);
    h.setTime(START + DAY + 2_000);
    await restarted.start();
    await until(() => h.requests.length === 3);
    h.requests[2].resolve(success());
    expect(await phase(restarted, "complete")).toMatchObject({ cached: 1, pageRecoveryUsed: false });
  });

  it("honors a server cooldown even for manual retries and after clearing", async () => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve({ ok: false, reason: "rate_limited", message: "slow down", retryAfterMs: 2 * DAY });
    expect(await phase(h.service, "paused")).toMatchObject({ retryAt: new Date(START + 2 * DAY).toISOString(), rateLimitUntil: new Date(START + 2 * DAY).toISOString() });
    await h.service.start({ manual: true });
    await h.service.clear();
    await h.service.start({ manual: true });
    expect(h.requests).toHaveLength(1);
    h.setTime(START + 2 * DAY);
    await h.service.start({ manual: true });
    await advance();
    await until(() => h.requests.length === 2);
    h.requests[1].resolve(success());
    await phase(h.service, "complete");
  });

  it("preserves old good files when storage fills and does not start queued requests", async () => {
    const h = harness([entry("old"), entry("a"), entry("b")]);
    h.records.set(url("old"), { url: url("old"), names: ["old"], blob: new Blob(["old"]), contentType: "image/png", byteLength: 3, cachedAt: new Date(START).toISOString() });
    h.store.put = vi.fn(async () => { throw new DOMException("full", "QuotaExceededError"); });
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve(success());
    expect(await phase(h.service, "paused")).toMatchObject({ pauseReason: "storage", cached: 1, bytes: 3, lastError: "full" });
    await advance();
    expect([...h.records.keys()]).toEqual([url("old")]);
    expect(h.requests).toHaveLength(1);
  });

  it("reports actual bytes after a smaller replacement allows the old image to be pruned", async () => {
    const h = harness([entry("a", url("new-a"))]);
    h.records.set(url("old-a"), { url: url("old-a"), names: ["a"], blob: new Blob(["x".repeat(100)]), contentType: "image/png", byteLength: 100, cachedAt: new Date(START).toISOString() });
    const originalPut = h.store.put;
    h.store.put = vi.fn(async (record, epoch) => {
      h.records.set(url("old-a"), { ...h.records.get(url("old-a"))!, names: [] });
      return originalPut(record, epoch);
    });
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve(success());
    expect(await phase(h.service, "complete")).toMatchObject({ downloaded: 1, cached: 1, bytes: 3 });
    expect(h.store.prune).toHaveBeenCalledWith([url("new-a")], expect.any(Number));
    expect([...h.records.keys()]).toEqual([url("new-a")]);
    expect(h.persisted().bytes).toBe(3);
  });

  it("measures actual bytes after reuse links release an orphaned old file", async () => {
    const h = harness([entry("a", url("shared"))]);
    h.records.set(url("old-a"), { url: url("old-a"), names: ["a"], blob: new Blob(["x".repeat(100)]), contentType: "image/png", byteLength: 100, cachedAt: new Date(START).toISOString() });
    h.records.set(url("shared"), { url: url("shared"), names: ["original"], blob: new Blob(["png"]), contentType: "image/png", byteLength: 3, cachedAt: new Date(START).toISOString() });
    const originalLink = h.store.link;
    h.store.link = vi.fn(async (source, names, epoch) => {
      h.records.set(url("old-a"), { ...h.records.get(url("old-a"))!, names: [] });
      return originalLink(source, names, epoch);
    });
    await h.service.start();
    expect(await phase(h.service, "complete")).toMatchObject({ reused: 1, downloaded: 0, cached: 1, bytes: 3 });
    expect(h.requests).toHaveLength(0);
  });

  it("reuses both cached files when two emoji names swap image URLs", async () => {
    const h = harness([entry("b", url("a")), entry("a", url("b"))]);
    for (const name of ["a", "b"]) h.records.set(url(name), { url: url(name), names: [name], blob: new Blob(["png"]), contentType: "image/png", byteLength: 3, cachedAt: new Date(START).toISOString() });
    await h.service.start();
    expect(await phase(h.service, "complete")).toMatchObject({ reused: 2, downloaded: 0, cached: 2, bytes: 6 });
    expect(h.requests).toHaveLength(0);
    expect(h.records.get(url("a"))?.names).toEqual(["b"]);
    expect(h.records.get(url("b"))?.names).toEqual(["a"]);
  });

  it("counts a committed image when pause happens before its write promise settles", async () => {
    const h = harness([entry("a")]);
    const originalPut = h.store.put;
    const heldResult = deferred<void>();
    h.store.put = vi.fn(async (record, epoch) => {
      const result = await originalPut(record, epoch);
      await heldResult.promise;
      return result;
    });
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve(success());
    await until(() => h.records.size === 1);
    expect(await h.service.pause()).toMatchObject({ userPaused: true, cached: 1, downloaded: 1, processed: 1, bytes: 3 });
    heldResult.resolve();
    await tick();
    expect(h.persisted()).toMatchObject({ phase: "paused", cached: 1, bytes: 3 });
  });

  it.each(["challenge", "blocked", "network_error"] as const)("honors Retry-After when the response is classified as %s", async (reason) => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve({ ok: false, reason, message: "wait", retryAfterMs: 2 * DAY });
    expect(await phase(h.service, "paused")).toMatchObject({ rateLimitUntil: new Date(START + 2 * DAY).toISOString() });
    await h.service.start({ manual: true, retryFailed: true, pageReady: true });
    expect(h.requests).toHaveLength(1);
  });

  it("throttles completion progress for 250ms and persists each HTTP start plus terminal state", async () => {
    const h = harness([entry("a"), entry("b")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    await tick();
    const initialWrites = h.deps.saveProgress.mock.calls.length;
    h.requests[0].resolve(success());
    await until(async () => (await h.service.get()).downloaded === 1);
    expect(h.deps.saveProgress).toHaveBeenCalledTimes(initialWrites);
    await advance(249);
    expect(h.deps.saveProgress).toHaveBeenCalledTimes(initialWrites);
    await advance(1);
    expect(h.deps.saveProgress).toHaveBeenCalledTimes(initialWrites + 1);
    await advance(1_750);
    h.requests[1].resolve(success());
    await phase(h.service, "complete");
    expect(h.persisted()).toMatchObject({ phase: "complete", downloaded: 2, lastRequestStartedAt: new Date(START + 2_000).toISOString() });
  });

  it("replaces an active batch without starting the replacement request before its rate slot", async () => {
    const h = harness();
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.setCatalog({ schemaVersion: 1, entries: [entry("a", url("new-a"))], lastSuccessAt: new Date(START).toISOString() });
    expect(await h.service.start()).toMatchObject({ phase: "scanning", total: 1 });
    expect(h.requests[0].signal.aborted).toBe(true);
    await advance();
    expect(h.requests[1].url).toBe(url("new-a"));
    h.requests.forEach((request) => request.resolve(success()));
    expect(await phase(h.service, "complete")).toMatchObject({ total: 1, cached: 1 });
    expect([...h.records.keys()]).toEqual([url("new-a")]);
  });

  it("does not replace an active batch just because catalog entries were reordered", async () => {
    const h = harness([entry("a"), entry("alias", url("a"))]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.setCatalog({ schemaVersion: 1, entries: [entry("alias", url("a")), entry("a")], lastSuccessAt: new Date(START).toISOString() });
    const before = await h.service.get();
    expect(await h.service.start()).toMatchObject({ jobId: before.jobId, cacheEpoch: before.cacheEpoch });
    expect(h.requests[0].signal.aborted).toBe(false);
    h.requests[0].resolve(success());
    await phase(h.service, "complete");
  });

  it("orders pending progress writes before a clear and never writes an older snapshot afterward", async () => {
    const h = harness();
    await h.service.start();
    await until(() => h.requests.length === 1);
    await tick();
    const originalSave = h.deps.saveProgress.getMockImplementation()!;
    const heldSave = deferred<void>();
    h.deps.saveProgress.mockImplementationOnce(async (value) => { await heldSave.promise; await originalSave(value); });
    h.requests[0].resolve(success());
    await until(async () => (await h.service.get()).downloaded === 1);
    vi.advanceTimersByTime(250);
    await tick();
    const clearing = h.service.clear();
    heldSave.resolve();
    await clearing;
    await advance(5_000);
    expect(h.persisted()).toMatchObject({ phase: "paused", userPaused: true, pauseReason: "cleared", cached: 0, bytes: 0 });
    expect(h.requests).toHaveLength(1);
    expect(h.records.size).toBe(0);
  });

  it("keeps one watchdog per active interval and stops scheduling after a fully cached scan", async () => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    expect(h.deps.schedule).toHaveBeenCalledExactlyOnceWith(START + 60_000);
    await Promise.all([h.service.start(), h.service.start()]);
    expect(h.deps.schedule).toHaveBeenCalledTimes(1);
    h.setTime(START + 60_000);
    await h.service.start();
    expect(h.deps.schedule).toHaveBeenLastCalledWith(START + 120_000);
    expect(h.deps.schedule).toHaveBeenCalledTimes(2);
    h.requests[0].resolve(success());
    await phase(h.service, "complete");
    await tick();
    expect(h.deps.cancelSchedule).toHaveBeenCalledTimes(1);
    const calls = h.deps.schedule.mock.calls.length;
    await h.service.start();
    await phase(h.service, "complete");
    expect(h.deps.schedule).toHaveBeenCalledTimes(calls);
  });

  it("does not overwrite a paused image retry state when only the directory is refreshing", async () => {
    const h = harness([entry("a")]);
    await h.service.start();
    await until(() => h.requests.length === 1);
    h.requests[0].resolve({ ok: false, reason: "network_error", message: "offline" });
    await phase(h.service, "paused");
    await h.service.catalogStarted();
    await h.service.catalogFailed("directory offline");
    await h.service.start();
    expect(await h.service.get()).toMatchObject({ phase: "paused", pauseReason: "network_error", lastError: "offline", retryAt: new Date(START + DAY).toISOString() });
    expect(h.requests).toHaveLength(1);
  });

  it("waits for an initial directory and preserves a user pause while it arrives", async () => {
    const h = harness([]);
    h.setCatalog({ schemaVersion: 1, entries: [] });
    expect(await h.service.start({ manual: true })).toMatchObject({ phase: "catalog", userPaused: false });
    await h.service.pause();
    h.setCatalog({ schemaVersion: 1, entries: [entry("a")], lastSuccessAt: new Date(START).toISOString() });
    await h.service.start();
    expect(h.requests).toHaveLength(0);
    expect((await h.service.get()).userPaused).toBe(true);
  });
});
