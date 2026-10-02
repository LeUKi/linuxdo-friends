import { createStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyTimedActivityRefreshSessionAtom,
  claimTimedActivityRefreshControllerAtom,
  loadTimedActivityRefreshSessionAtom,
  observeTimedActivityRefreshSessionAtom,
  patchTimedActivityRefreshSessionAtom,
  registerTimedActivityRefreshSurfaceAtom,
  resetTimedActivityRefreshSessionObserverForTest,
  timedActivityRefreshSessionAtom,
  unregisterTimedActivityRefreshSurfaceAtom
} from "./timedActivityRefreshAtoms";
import { defaultTimedActivityRefreshSession, TIMED_ACTIVITY_SESSION_STORAGE_KEY, type TimedActivityRefreshSession } from "../storage/timedActivityRefreshSessionStorage";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const session = (activeRunId?: string): TimedActivityRefreshSession => ({ ...defaultTimedActivityRefreshSession("2026-10-02T00:00:00.000Z"), activeRunId });
beforeEach(() => resetTimedActivityRefreshSessionObserverForTest());
afterEach(() => vi.unstubAllGlobals());

describe("timed activity session reply ordering", () => {
  it.each(["read", "patch", "load", "register", "unregister", "claim"] as const)("cannot restore a stopped round from a late %s reply", async (operation) => {
    const pending = deferred<{ ok: true; data: TimedActivityRefreshSession }>();
    vi.stubGlobal("chrome", { runtime: { sendMessage: vi.fn(() => pending.promise) } });
    const store = createStore();
    store.set(timedActivityRefreshSessionAtom, session("old-run"));
    const work = operation === "read" ? store.set(patchTimedActivityRefreshSessionAtom, {})
      : operation === "patch" ? store.set(patchTimedActivityRefreshSessionAtom, { pendingDue: true })
      : operation === "load" ? store.set(loadTimedActivityRefreshSessionAtom)
      : operation === "register" ? store.set(registerTimedActivityRefreshSurfaceAtom, "panel")
      : operation === "unregister" ? store.set(unregisterTimedActivityRefreshSurfaceAtom, "panel")
      : store.set(claimTimedActivityRefreshControllerAtom, "panel");
    const stopped = session();
    store.set(applyTimedActivityRefreshSessionAtom, stopped);
    pending.resolve({ ok: true, data: session("old-run") });
    const result = await work;
    expect(store.get(timedActivityRefreshSessionAtom)).toBe(stopped);
    if (operation === "read" || operation === "patch" || operation === "claim") expect(result).toBe(stopped);
  });

  it("keeps a newer round even when replies have identical timestamps and arrive out of order", async () => {
    const oldRead = deferred<{ ok: true; data: TimedActivityRefreshSession }>();
    const newRead = deferred<{ ok: true; data: TimedActivityRefreshSession }>();
    vi.stubGlobal("chrome", { runtime: { sendMessage: vi.fn().mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise) } });
    const store = createStore();
    const oldWork = store.set(patchTimedActivityRefreshSessionAtom, {});
    const newWork = store.set(patchTimedActivityRefreshSessionAtom, {});
    newRead.resolve({ ok: true, data: session("new-run") }); await newWork;
    oldRead.resolve({ ok: true, data: session("old-run") });
    expect((await oldWork).activeRunId).toBe("new-run");
    expect(store.get(timedActivityRefreshSessionAtom).activeRunId).toBe("new-run");
  });

  it("keeps response invalidation local to each Jotai store", async () => {
    const pending = deferred<{ ok: true; data: TimedActivityRefreshSession }>();
    vi.stubGlobal("chrome", { runtime: { sendMessage: vi.fn(() => pending.promise) } });
    const first = createStore(); const second = createStore();
    const work = first.set(patchTimedActivityRefreshSessionAtom, {});
    second.set(applyTimedActivityRefreshSessionAtom, session("other-page"));
    pending.resolve({ ok: true, data: session("first-page") }); await work;
    expect(first.get(timedActivityRefreshSessionAtom).activeRunId).toBe("first-page");
    expect(second.get(timedActivityRefreshSessionAtom).activeRunId).toBe("other-page");
  });

  it("invalidates old storage reloads as soon as a newer storage change arrives", async () => {
    const oldRead = deferred<Record<string, unknown>>(); const newRead = deferred<Record<string, unknown>>();
    let onChange!: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
    vi.stubGlobal("chrome", { storage: {
      session: { get: vi.fn().mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise) },
      onChanged: { addListener: (listener: typeof onChange) => { onChange = listener; } }
    } });
    const store = createStore(); store.set(timedActivityRefreshSessionAtom, session());
    const unsubscribe = store.set(observeTimedActivityRefreshSessionAtom);
    onChange({ [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: { newValue: session("old-run") } }, "session");
    onChange({ [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: { newValue: session("new-run") } }, "session");
    oldRead.resolve({ [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: session("old-run") });
    await Promise.resolve(); await Promise.resolve();
    expect(store.get(timedActivityRefreshSessionAtom).activeRunId).toBeUndefined();
    newRead.resolve({ [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: session("new-run") });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(store.get(timedActivityRefreshSessionAtom).activeRunId).toBe("new-run");
    unsubscribe?.();
  });
});
