import { describe, expect, it, vi } from "vitest";
import type { ContentScriptEmojiResponse } from "../shared/types";
import { EMOJI_CATALOG_TTL_MS, EMOJI_RETRY_DELAY_MS, emptyEmojiCatalog, type EmojiCatalogState } from "../domain/emojiCatalog";
import { createEmojiCatalogService } from "./emojiCatalog";

const initialNow = Date.parse("2026-09-29T00:00:00.000Z");
const oldSuccess = new Date(initialNow - EMOJI_CATALOG_TTL_MS).toISOString();
const oldEntries = [{ name: "old", group: "custom", url: "https://linux.do/old.png" }];
const oldState: EmojiCatalogState = { schemaVersion: 1, entries: oldEntries, lastSuccessAt: oldSuccess };
const freshPayload = { custom: [{ name: "new", url: "/new.png" }] };
const attempt = new Date(initialNow).toISOString();
const success = (): ContentScriptEmojiResponse => ({ ok: true, catalog: freshPayload, requestCount: 1, requestAttemptedAts: [attempt] });
const challenge = (): ContentScriptEmojiResponse => ({ ok: false, reason: "challenge", error: "CF", requestCount: 1, requestAttemptedAts: [attempt] });

function setup(initial: EmojiCatalogState = oldState) {
  let state = structuredClone(initial);
  let time = initialNow;
  const deps = {
    load: vi.fn(async () => structuredClone(state)),
    save: vi.fn(async (next: EmojiCatalogState) => { state = structuredClone(next); }),
    request: vi.fn(async (): Promise<ContentScriptEmojiResponse> => success()),
    requestFromPage: vi.fn(async (): Promise<ContentScriptEmojiResponse | null> => null),
    isBusy: vi.fn(() => false),
    recordAttempts: vi.fn(async (_attempts: string[]) => undefined),
    schedule: vi.fn(async (_when: number) => undefined),
    now: () => time
  };
  const service = createEmojiCatalogService(deps);
  return { service, deps, state: () => state, advance: (milliseconds: number) => { time += milliseconds; } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((fulfill, fail) => { resolve = fulfill; reject = fail; });
  return { promise, resolve, reject };
}

describe("emoji catalog service scheduling and cache", () => {
  it("loads a first catalog and schedules the next success-based 15-day deadline", async () => {
    const { service, deps, state } = setup(emptyEmojiCatalog());
    const next = await service.refresh();
    expect(next.entries).toEqual([{ name: "new", group: "custom", url: "https://linux.do/new.png" }]);
    expect(state().lastSuccessAt).toBe(attempt);
    expect(deps.recordAttempts).toHaveBeenCalledWith([attempt]);
    expect(deps.schedule).toHaveBeenLastCalledWith(initialNow + EMOJI_CATALOG_TTL_MS);
  });

  it("waits before the exact TTL boundary and updates at the boundary", async () => {
    const { service, deps, advance } = setup({ ...oldState, lastSuccessAt: new Date(initialNow - EMOJI_CATALOG_TTL_MS + 1).toISOString() });
    await service.refresh();
    expect(deps.request).not.toHaveBeenCalled();
    advance(1);
    await service.refresh();
    expect(deps.request).toHaveBeenCalledTimes(1);
  });

  it("reconciles after worker restarts without requesting before the alarm", async () => {
    const { service, deps } = setup({ ...oldState, nextRetryAt: new Date(initialNow + EMOJI_RETRY_DELAY_MS).toISOString() });
    await service.reconcile();
    expect(deps.schedule).toHaveBeenCalledWith(initialNow + EMOJI_RETRY_DELAY_MS);
    expect(deps.request).not.toHaveBeenCalled();
  });

  it("schedules an overdue first run promptly on restart", async () => {
    const { service, deps } = setup(emptyEmojiCatalog());
    await service.reconcile();
    expect(deps.schedule).toHaveBeenCalledWith(initialNow + 1000);
  });

  it("manual refresh can skip an otherwise fresh cache deadline", async () => {
    const { service, deps } = setup({ ...oldState, lastSuccessAt: attempt });
    await service.refresh({ force: true });
    expect(deps.request).toHaveBeenCalledTimes(1);
  });

  it("merges concurrent manual, automatic, and page-ready work", async () => {
    const { service, deps } = setup();
    const pending = deferred<ContentScriptEmojiResponse>();
    deps.request.mockReturnValue(pending.promise);
    const automatic = service.refresh();
    const manual = service.refresh({ force: true });
    const pageReady = service.refresh({ pageReady: true });
    expect(automatic).toBe(manual);
    expect(pageReady).toBe(automatic);
    expect(service.active).toBe(automatic);
    pending.resolve(success());
    await automatic;
    expect(deps.request).toHaveBeenCalledTimes(1);
    expect(service.active).toBeUndefined();
  });

  it.each([false, true])("defers while busy without losing the dictionary (manual=%s)", async (force) => {
    const { service, deps, state } = setup();
    deps.isBusy.mockReturnValue(true);
    const result = await service.refresh({ force });
    expect(state()).toEqual(oldState);
    expect(result.entries).toEqual(oldEntries);
    if (force) expect(result.lastError).toContain("后台任务");
    expect(deps.save).not.toHaveBeenCalled();
    expect(deps.request).not.toHaveBeenCalled();
    expect(deps.schedule).toHaveBeenCalledWith(initialNow + 60000);
  });
});

describe("emoji catalog failures and page recovery", () => {
  it("manual refresh and page recovery respect a server Retry-After deadline", async () => {
    const { service, deps, state, advance } = setup();
    deps.request.mockResolvedValueOnce({ ok: false, reason: "rate_limited", error: "限流", retryAfterMs: 60000 });
    await service.refresh();
    expect(state().rateLimitUntil).toBe(new Date(initialNow + 60000).toISOString());
    const restarted = createEmojiCatalogService(deps);
    await restarted.refresh({ force: true });
    await restarted.refresh({ pageReady: true });
    expect(deps.request).toHaveBeenCalledTimes(1);
    expect(deps.requestFromPage).not.toHaveBeenCalled();
    advance(60000);
    await restarted.refresh({ force: true });
    expect(deps.request).toHaveBeenCalledTimes(2);
    expect(state().rateLimitUntil).toBeUndefined();
  });

  it.each(["challenge", "blocked", "network_error", "invalid_response"] as const)("honors Retry-After for %s without a premature page fallback", async (reason) => {
    const { service, deps, state, advance } = setup();
    deps.request.mockResolvedValueOnce({ ok: false, reason, error: "wait", retryAfterMs: 60000 });
    await service.refresh();
    expect(deps.requestFromPage).not.toHaveBeenCalled();
    expect(state().rateLimitUntil).toBe(new Date(initialNow + 60000).toISOString());
    const restarted = createEmojiCatalogService(deps);
    await restarted.refresh({ force: true });
    await restarted.refresh({ pageReady: true });
    expect(deps.request).toHaveBeenCalledTimes(1);
    expect(deps.requestFromPage).not.toHaveBeenCalled();
    advance(60000);
    await restarted.refresh({ force: true });
    expect(deps.request).toHaveBeenCalledTimes(2);
    expect(state().rateLimitUntil).toBeUndefined();
  });

  it("schedules a deferred ready-page recovery at the server deadline instead of losing the ready transition", async () => {
    const { service, deps, state, advance } = setup();
    deps.request.mockResolvedValueOnce({ ok: false, reason: "challenge", error: "CF", retryAfterMs: 60000 });
    await service.refresh();
    advance(30000);
    await service.refresh({ pageReady: true });
    expect(deps.requestFromPage).not.toHaveBeenCalled();
    expect(deps.schedule).toHaveBeenLastCalledWith(initialNow + 60000);
    expect(state().waitingForPage).toBe(true);
    advance(30000);
    deps.requestFromPage.mockResolvedValue(success());
    await service.refresh({ pageReady: true });
    expect(deps.requestFromPage).toHaveBeenCalledTimes(1);
    expect(state().entries[0].name).toBe("new");
  });

  it.each([Number.MAX_VALUE, Infinity])("caps an extreme retry delay %s only at the valid Date boundary", async (retryAfterMs) => {
    const { service, deps, state } = setup();
    deps.request.mockResolvedValue({ ok: false, reason: "challenge", error: "wait", retryAfterMs });
    await service.refresh();
    const maximumDate = new Date(8_640_000_000_000_000).toISOString();
    expect(state()).toMatchObject({ entries: oldEntries, nextRetryAt: maximumDate, rateLimitUntil: maximumDate });
    expect(deps.requestFromPage).not.toHaveBeenCalled();
  });

  it("preserves a legitimate long server deadline instead of shortening it to the retry interval", async () => {
    const { service, deps, state } = setup();
    const retryAfterMs = 45 * EMOJI_RETRY_DELAY_MS;
    deps.request.mockResolvedValue({ ok: false, reason: "blocked", error: "wait", retryAfterMs });
    await service.refresh();
    expect(state()).toMatchObject({ nextRetryAt: new Date(initialNow + retryAfterMs).toISOString(), rateLimitUntil: new Date(initialNow + retryAfterMs).toISOString() });
  });

  it.each([NaN, -1])("does not produce an invalid date from malformed retry delay %s", async (retryAfterMs) => {
    const { service, deps, state } = setup();
    deps.request.mockResolvedValue({ ok: false, reason: "rate_limited", error: "wait", retryAfterMs });
    await service.refresh();
    expect(state().nextRetryAt).toBe(new Date(initialNow + EMOJI_RETRY_DELAY_MS).toISOString());
    expect(state().rateLimitUntil).toBeUndefined();
  });

  it.each(["challenge", "blocked", "network_error", "invalid_response"] as const)("preserves the directory and success timestamp on %s", async (reason) => {
    const { service, deps, state, advance } = setup();
    deps.request.mockResolvedValue({ ok: false, reason, error: reason, requestAttemptedAts: [attempt] });
    await service.refresh();
    expect(state()).toMatchObject({ entries: oldEntries, lastSuccessAt: oldSuccess, lastError: reason, nextRetryAt: new Date(initialNow + EMOJI_RETRY_DELAY_MS).toISOString() });
    expect(state().waitingForPage).toBe(reason === "challenge");
    advance(EMOJI_RETRY_DELAY_MS - 1);
    await service.refresh();
    expect(deps.request).toHaveBeenCalledTimes(1);
    advance(1);
    await service.refresh();
    expect(deps.request).toHaveBeenCalledTimes(2);
  });

  it("respects long retry-after and does not retry 429 through a page", async () => {
    const { service, deps, state } = setup();
    deps.request.mockResolvedValue({ ok: false, reason: "rate_limited", error: "slow", retryAfterMs: 3 * EMOJI_RETRY_DELAY_MS, requestAttemptedAts: [attempt] });
    await service.refresh();
    expect(state().nextRetryAt).toBe(new Date(initialNow + 3 * EMOJI_RETRY_DELAY_MS).toISOString());
    expect(deps.requestFromPage).not.toHaveBeenCalled();
  });

  it("uses a page fallback and records both real request attempts", async () => {
    const { service, deps, state } = setup();
    deps.request.mockResolvedValue(challenge());
    deps.requestFromPage.mockResolvedValue({ ...success(), requestAttemptedAts: [new Date(initialNow + 10).toISOString()] });
    await service.refresh();
    expect(state().entries[0].name).toBe("new");
    expect(state().waitingForPage).toBeUndefined();
    expect(deps.recordAttempts).toHaveBeenCalledWith([attempt, new Date(initialNow + 10).toISOString()]);
  });

  it("retains the primary CF failure when the page transport is unavailable", async () => {
    const { service, deps, state } = setup();
    deps.request.mockResolvedValue(challenge());
    deps.requestFromPage.mockResolvedValue({ ok: false, reason: "unavailable", error: "no page" });
    await service.refresh();
    expect(state()).toMatchObject({ entries: oldEntries, waitingForPage: true, lastError: "CF" });
    expect(deps.recordAttempts).toHaveBeenCalledWith([attempt]);
  });

  it.each([null, [], { group: {} }, { group: [{ name: 17 }] }, { group: [{ name: "hugs", url: "javascript:alert(1)" }] }])("does not overwrite cache for invalid JSON shape %j", async (catalog) => {
    const { service, deps, state } = setup();
    deps.request.mockResolvedValue({ ok: true, catalog, requestAttemptedAts: [attempt] });
    await service.refresh();
    expect(state()).toMatchObject({ entries: oldEntries, lastSuccessAt: oldSuccess });
    expect(state().lastError).toBeTruthy();
    expect(state().nextRetryAt).toBe(new Date(initialNow + EMOJI_RETRY_DELAY_MS).toISOString());
  });

  it("consumes CF page recovery once and does not repeat it on heartbeats", async () => {
    const { service, deps, state } = setup({ ...oldState, waitingForPage: true, nextRetryAt: new Date(initialNow + EMOJI_RETRY_DELAY_MS).toISOString() });
    deps.requestFromPage.mockResolvedValue(challenge());
    await service.refresh({ pageReady: true });
    expect(deps.save.mock.calls[0][0].waitingForPage).toBe(false);
    expect(state().waitingForPage).toBe(false);
    for (let index = 0; index < 4; index += 1) await service.refresh({ pageReady: true });
    expect(deps.requestFromPage).toHaveBeenCalledTimes(1);
    expect(deps.request).not.toHaveBeenCalled();
  });

  it("retains the recovery flag when a busy background postpones it", async () => {
    const { service, deps, state } = setup({ ...oldState, waitingForPage: true, nextRetryAt: new Date(initialNow + EMOJI_RETRY_DELAY_MS).toISOString() });
    deps.isBusy.mockReturnValue(true);
    await service.refresh({ pageReady: true });
    expect(state().waitingForPage).toBe(true);
    deps.isBusy.mockReturnValue(false);
    deps.requestFromPage.mockResolvedValue(success());
    await service.refresh({ pageReady: true });
    expect(deps.requestFromPage).toHaveBeenCalledTimes(1);
    expect(state().entries[0].name).toBe("new");
  });

  it("keeps consumed page recovery after restarting the service", async () => {
    const { service, deps } = setup({ ...oldState, waitingForPage: true, nextRetryAt: new Date(initialNow + EMOJI_RETRY_DELAY_MS).toISOString() });
    deps.requestFromPage.mockResolvedValue(challenge());
    await service.refresh({ pageReady: true });
    const restarted = createEmojiCatalogService(deps);
    await restarted.refresh({ pageReady: true });
    expect(deps.requestFromPage).toHaveBeenCalledTimes(1);
  });

  it("contains page transport exceptions and schedules cache-preserving recovery", async () => {
    const { service, deps, state } = setup();
    deps.request.mockResolvedValue(challenge());
    deps.requestFromPage.mockRejectedValue(new Error("tab disappeared"));
    await service.refresh();
    expect(state()).toMatchObject({ entries: oldEntries, lastSuccessAt: oldSuccess });
    expect(state().lastError).toBeTruthy();
    expect(deps.schedule).toHaveBeenLastCalledWith(initialNow + EMOJI_RETRY_DELAY_MS);
  });
});

describe("emoji catalog reset races", () => {
  it("discards an old in-flight result after full reset", async () => {
    const { service, deps, state } = setup();
    const pending = deferred<ContentScriptEmojiResponse>();
    deps.request.mockReturnValue(pending.promise);
    const refreshing = service.refresh();
    await Promise.resolve();
    expect(deps.request).toHaveBeenCalledTimes(1);
    const resetting = service.reset();
    pending.resolve(success());
    await Promise.all([refreshing, resetting]);
    expect(state()).toEqual(emptyEmojiCatalog());
    expect(deps.recordAttempts).not.toHaveBeenCalled();
    expect(deps.save.mock.calls.every(([saved]) => saved.entries.every((entry) => entry.name !== "new"))).toBe(true);
    expect(deps.schedule).toHaveBeenLastCalledWith(initialNow + 60000);
  });

  it("finishes reset even if the old request rejects", async () => {
    const { service, deps, state } = setup();
    const pending = deferred<ContentScriptEmojiResponse>();
    deps.request.mockReturnValue(pending.promise);
    const refreshing = service.refresh().catch(() => undefined);
    await Promise.resolve();
    const resetting = service.reset();
    pending.reject(new Error("request cancelled"));
    await Promise.all([refreshing, resetting]);
    expect(state()).toEqual(emptyEmojiCatalog());
    expect(service.active).toBeUndefined();
  });

  it("clears a refresh that was already writing when reset began", async () => {
    const { service, deps, state } = setup();
    const writeStarted = deferred<void>();
    const finishWrite = deferred<void>();
    const originalSave = deps.save.getMockImplementation()!;
    deps.save.mockImplementation(async (next) => {
      if (next.entries.some((entry) => entry.name === "new")) {
        writeStarted.resolve();
        await finishWrite.promise;
      }
      await originalSave(next);
    });
    const refreshing = service.refresh();
    await writeStarted.promise;
    const resetting = service.reset();
    finishWrite.resolve();
    await Promise.all([refreshing, resetting]);
    expect(state()).toEqual(emptyEmojiCatalog());
    expect(deps.recordAttempts).not.toHaveBeenCalled();
  });
});
