import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultAppState } from "../domain/defaultState";
import type { AppState, ContentScriptAvatarResponse } from "../shared/types";
import { createAvatarCacheService } from "./avatars";
import { emptyAvatarFetchState, type AvatarFetchState } from "../storage/avatarFetchStorage";

const url = (name: string) => `https://linux.do/user_avatar/linux.do/${name}/48/1.png`;
const success = (name: string): ContentScriptAvatarResponse => ({ ok: true, username: name, sourceUrl: url(name), dataUrl: "data:image/png;base64,YWJj", contentType: "image/png", byteLength: 3, requestCount: 1 });
const failure: ContentScriptAvatarResponse = { ok: false, reason: "network_error", error: "offline", requestCount: 1 };
function harness(names = ["a"], initial = emptyAvatarFetchState()) {
  let state: AppState = { ...defaultAppState, friendProfiles: Object.fromEntries(names.map((username) => [username, { username, avatarUrl: url(username), refreshedAt: "2026-10-01T00:00:00Z" }])) };
  let progress = initial;
  const request = vi.fn(async (target: { username: string; avatarUrl: string }, _signal: AbortSignal) => ({ ...success(target.username), sourceUrl: target.avatarUrl }) as ContentScriptAvatarResponse | null);
  const commit = vi.fn(async (source: string, response: ContentScriptAvatarResponse, isCurrent: () => boolean) => {
    if (!isCurrent() || !response.ok) return;
    for (const profile of Object.values(state.friendProfiles)) if (profile.avatarUrl === source) state = { ...state, avatarCache: { ...state.avatarCache, [profile.username]: { ...response, username: profile.username, updatedAt: new Date().toISOString() } } };
  });
  const deps = { loadState: async () => state, loadProgress: async () => structuredClone(progress), saveProgress: async (next: AvatarFetchState) => { progress = structuredClone(next); }, request, commit, validateCache: vi.fn(async () => true), canRequest: () => true };
  return { service: createAvatarCacheService(deps), deps, request, commit, state: () => state, progress: () => progress, setState: (next: AppState) => { state = next; } };
}
async function tick() { for (let index = 0; index < 60; index++) await Promise.resolve(); }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-03T00:00:00Z")); });
afterEach(() => vi.useRealTimers());

describe("avatar request queue", () => {
  it("coalesces windows and reuses the exact cached URL without more requests", async () => {
    const h = harness();
    await Promise.all([h.service.enqueue(), h.service.enqueue(), h.service.enqueue()]);
    await h.service.idle();
    await h.service.enqueue(); await h.service.idle();
    expect(h.request).toHaveBeenCalledTimes(1);
  });

  it("does not retry failures due to broadcasts or passage of time; a later refresh can retry", async () => {
    const h = harness(); h.request.mockResolvedValue(failure);
    await h.service.enqueue(); await h.service.idle();
    for (let n = 0; n < 20; n++) await h.service.enqueue();
    await h.service.idle();
    expect(h.request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(h.request).toHaveBeenCalledTimes(1);
    await h.service.enqueue(); await h.service.idle();
    expect(h.request).toHaveBeenCalledTimes(2);
  });

  it("is single flight and spaces all starts by two seconds, including version changes", async () => {
    const h = harness(["a", "b"]);
    let resolve!: (r: ContentScriptAvatarResponse) => void;
    h.request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await h.service.enqueue(); await tick();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.request).toHaveBeenCalledTimes(1);
    resolve(success("a")); await tick();
    expect(h.request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000); await h.service.idle();
    expect(h.request).toHaveBeenCalledTimes(2);
    const state = h.state();
    h.setState({ ...state, friendProfiles: { ...state.friendProfiles, a: { ...state.friendProfiles.a, avatarUrl: `${url("a")}?v=2` } } });
    await h.service.enqueue(); await tick();
    expect(h.request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_000); await h.service.idle();
    expect(h.request).toHaveBeenCalledTimes(3);
    expect(h.state().avatarCache.a.sourceUrl).toContain("?v=2");
  });

  it("retains cooldowns and an in-flight lease across worker recreation", async () => {
    const h = harness(); h.request.mockResolvedValue(failure);
    await h.service.enqueue(); await h.service.idle();
    const restarted = createAvatarCacheService(h.deps);
    await restarted.enqueue(); await restarted.idle();
    expect(h.request).toHaveBeenCalledTimes(1);
    const inFlight = harness(["a", "b"]);
    inFlight.request.mockImplementation(() => new Promise(() => undefined));
    await inFlight.service.enqueue(); await tick();
    const second = createAvatarCacheService(inFlight.deps);
    await second.enqueue(["b"]); await second.idle();
    expect(inFlight.request).toHaveBeenCalledTimes(1);
    await inFlight.service.reset();
  });

  it("halts a rate-limited batch and persists Retry-After globally", async () => {
    const h = harness(["a", "b"]);
    h.request.mockResolvedValue({ ok: false, reason: "rate_limited", error: "429", retryAfterMs: 600_000 });
    await h.service.enqueue(); await h.service.idle();
    await vi.advanceTimersByTimeAsync(300_000);
    await h.service.enqueue(["b"]); await h.service.idle();
    expect(h.request).toHaveBeenCalledTimes(1);
    expect(h.progress().blockedUntil).toBeGreaterThan(Date.now());
  });

  it("does not commit late results or leave reset progress behind", async () => {
    const h = harness();
    let resolve!: (r: ContentScriptAvatarResponse) => void;
    h.request.mockImplementation(() => new Promise((done) => { resolve = done; }));
    await h.service.enqueue(); await tick();
    const signal = h.request.mock.calls[0][1];
    await h.service.reset();
    expect(signal.aborted).toBe(true);
    resolve(success("a")); await h.service.idle();
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.progress()).toEqual(emptyAvatarFetchState());
  });

  it("processes more than twenty targets even when the earliest one fails", async () => {
    const h = harness(Array.from({ length: 23 }, (_, i) => `u${i}`));
    h.request.mockResolvedValueOnce(failure);
    await h.service.enqueue(); await vi.advanceTimersByTimeAsync(46_000); await h.service.idle();
    expect(h.request).toHaveBeenCalledTimes(23);
  });

  it("keeps an old image after a failed replacement and redownloads damaged exact entries", async () => {
    const h = harness();
    await h.service.enqueue(); await h.service.idle();
    const old = h.state().avatarCache.a;
    h.setState({ ...h.state(), friendProfiles: { a: { ...h.state().friendProfiles.a, avatarUrl: `${url("a")}?v=2` } } });
    h.request.mockResolvedValue(failure);
    await h.service.enqueue(); await vi.advanceTimersByTimeAsync(2_000); await h.service.idle();
    expect(h.state().avatarCache.a).toEqual(old);
    const damaged = harness();
    damaged.setState({ ...damaged.state(), avatarCache: { a: old } });
    damaged.deps.validateCache.mockResolvedValue(false);
    await damaged.service.enqueue(); await damaged.service.idle();
    expect(damaged.request).toHaveBeenCalledTimes(1);
  });

  it("stops on a missing receiver without spinning or automatically retrying", async () => {
    const h = harness(["a", "b"]); h.request.mockResolvedValue(null);
    await h.service.enqueue(); await h.service.idle();
    await h.service.enqueue(); await h.service.idle();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(h.request).toHaveBeenCalledTimes(1);
    expect(h.commit).not.toHaveBeenCalled();
    const connected = createAvatarCacheService({ ...h.deps, pageReady: () => true });
    h.request.mockImplementation(async (target) => success(target.username));
    await connected.enqueue(undefined, { pageReady: true });
    await vi.advanceTimersByTimeAsync(4_000); await connected.idle();
    expect(h.request).toHaveBeenCalledTimes(3);
  });
});
