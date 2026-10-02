import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addFriendFromProfile } from "../domain/friends";
import { defaultAppState } from "../domain/defaultState";
import { normalizeDredgeRule, upsertDredgeRule } from "../domain/laoFinds";
import type { AppState } from "../shared/types";
import { createMockStorage } from "../test/mockStorage";
import { claimTimedActivityRefreshController, loadTimedActivityRefreshSessionState, patchTimedActivityRefreshSessionState, registerTimedActivityRefreshSurface, TIMED_ACTIVITY_SESSION_STORAGE_KEY } from "../storage/timedActivityRefreshSessionStorage";
import { createDredgeRunCoordinator } from "./dredgeRunCoordinator";

async function fixture() {
  const storage = createMockStorage();
  let state: AppState = {
    ...addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: new Date().toISOString() }),
    settings: { ...defaultAppState.settings, timedActivityRefreshEnabled: true, timedActivityRefreshIntervalMinutes: 1 / 6 },
    laoFindsStartedAt: "2026-01-01T00:00:00.000Z",
    dredgeRules: [normalizeDredgeRule({ schemaVersion: 2, id: "a", name: "a", mode: "allow", enabled: true, usernames: ["neo"], kinds: ["reply", "boost"], patterns: [] })!]
  };
  await registerTimedActivityRefreshSurface("panel", "side-panel", storage);
  const retire = vi.fn();
  const deps = {
    loadState: async () => state,
    loadSession: () => loadTimedActivityRefreshSessionState(storage),
    patchSession: (patch: Parameters<typeof patchTimedActivityRefreshSessionState>[0]) => patchTimedActivityRefreshSessionState(patch, storage),
    claim: (id: string) => claimTimedActivityRefreshController(id, storage),
    isRequestRunning: () => false,
    retire
  };
  const runs = createDredgeRunCoordinator(deps);
  const toggle = (enabled: boolean) => runs.serialize(async () => {
    await runs.assertIdle();
    state = upsertDredgeRule(state, { id: "a", enabled });
    return state;
  });
  return { runs, toggle, storage, deps, retire, state: () => state, setInterval: (minutes: number) => { state = { ...state, settings: { ...state.settings, timedActivityRefreshIntervalMinutes: minutes } }; } };
}

describe("whole dredge round coordination", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T00:00:00.000Z")); });
  afterEach(() => vi.useRealTimers());

  it("reads the latest toggled rules when the toggle wins the start race", async () => {
    const f = await fixture();
    const oldHistory = f.state().laoFindsItems;
    const toggle = f.toggle(false);
    const start = f.runs.serialize(() => f.runs.begin("panel", "timed"));
    await toggle;
    expect((await start).scopes).toEqual([]);
    expect(f.state().laoFindsItems).toEqual(oldHistory);
    expect(f.state().laoFindsStartedAt).toBe(new Date().toISOString());
  });

  it("locks toggles for the whole round, even between network requests, then unlocks", async () => {
    const f = await fixture();
    const start = f.runs.serialize(() => f.runs.begin("panel", "timed"));
    const toggle = f.toggle(false);
    const run = await start;
    await expect(toggle).rejects.toThrow("整轮");
    expect(run.scopes).toHaveLength(2);
    expect(f.state().dredgeRules[0].enabled).toBe(true);
    expect(f.state().laoFindsStartedAt).toBe("2026-01-01T00:00:00.000Z");
    await expect(f.toggle(false)).rejects.toThrow("整轮");
    await f.runs.serialize(() => f.runs.finish(run.runId!, "success"));
    await expect(f.toggle(false)).resolves.toMatchObject({ dredgeRules: [{ enabled: false }] });
  });

  it("allows only one begin and ignores old completion or cancellation after a new run", async () => {
    const f = await fixture();
    const first = await f.runs.serialize(() => f.runs.begin("panel", "manual"));
    await expect(f.runs.serialize(() => f.runs.begin("panel", "manual"))).rejects.toThrow("已有刷新");
    await f.runs.serialize(() => f.runs.finish(first.runId!, "cancel"));
    const second = await f.runs.serialize(() => f.runs.begin("panel", "manual"));
    for (const outcome of ["success", "failure", "cancel"] as const) {
      expect((await f.runs.serialize(() => f.runs.finish(first.runId!, outcome))).activeRunId).toBe(second.runId);
    }
    await expect(f.runs.serialize(() => f.runs.assertActive(first.runId!))).rejects.toThrow("已停止");
  });

  it("uses the latest interval at finish and releases failures without a catch-up round", async () => {
    const f = await fixture();
    const run = await f.runs.serialize(() => f.runs.begin("panel", "manual"));
    f.setInterval(59 / 60);
    vi.setSystemTime(new Date("2026-10-01T00:00:10.000Z"));
    const done = await f.runs.serialize(() => f.runs.finish(run.runId!, "success"));
    expect(done.nextDueAt).toBe("2026-10-01T00:01:09.000Z");
    const second = await f.runs.serialize(() => f.runs.begin("panel", "manual"));
    const failed = await f.runs.serialize(() => f.runs.finish(second.runId!, "failure", "验证", "challenge"));
    expect(failed).toMatchObject({ pausedReason: "challenge", pendingDue: false });
    expect(failed.activeRunId).toBeUndefined();
    await expect(f.toggle(false)).resolves.toBeDefined();
  });

  it("releases a lost surface or restarted backend and cannot revive the old run", async () => {
    const f = await fixture();
    const run = await f.runs.serialize(() => f.runs.begin("panel", "manual"));
    vi.advanceTimersByTime(30_001);
    expect((await f.runs.serialize(f.runs.reconcile)).activeRunId).toBeUndefined();
    expect(f.retire).toHaveBeenCalledWith(run.runId);
    await registerTimedActivityRefreshSurface("panel", "side-panel", f.storage);
    const second = await f.runs.serialize(() => f.runs.begin("panel", "manual"));
    const restarted = createDredgeRunCoordinator(f.deps);
    expect((await restarted.serialize(restarted.reconcile)).activeRunId).toBeUndefined();
    await expect(restarted.serialize(() => restarted.assertActive(second.runId!))).rejects.toThrow("已停止");
  });

  it("reads sessions without writing and merges unrelated patches without erasing run identity", async () => {
    const f = await fixture();
    const run = await f.runs.serialize(() => f.runs.begin("panel", "manual"));
    const set = vi.spyOn(f.storage, "set");
    await f.runs.serialize(f.runs.reconcile);
    await patchTimedActivityRefreshSessionState({}, f.storage);
    expect(set).not.toHaveBeenCalled();
    await Promise.all([
      patchTimedActivityRefreshSessionState({ pendingDue: true }, f.storage),
      patchTimedActivityRefreshSessionState({ nextDueAt: "2026-10-01T00:01:00.000Z" }, f.storage)
    ]);
    expect(f.storage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY]).toMatchObject({ activeRunId: run.runId, pendingDue: true, nextDueAt: "2026-10-01T00:01:00.000Z" });
  });
});
