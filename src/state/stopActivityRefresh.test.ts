import { createStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultAppState } from "../domain/defaultState";
import { defaultTimedActivityRefreshSession } from "../storage/timedActivityRefreshSessionStorage";
import { appStateAtom, loadingAtom, refreshFriendActivityForTimedRunAtom, siteDataProgressAtom, stopActivityRefreshAtom } from "./atoms";
import { timedActivityRefreshSessionAtom } from "./timedActivityRefreshAtoms";
import type { BackgroundResponse, StopActivityRefreshResult } from "../shared/types";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function setup() {
  const store = createStore();
  const initial = { ...defaultAppState, settings: { ...defaultAppState.settings, timedActivityRefreshEnabled: true } };
  store.set(appStateAtom, initial);
  store.set(timedActivityRefreshSessionAtom, { ...defaultTimedActivityRefreshSession(), activeRunId: "run-1" });
  const progress = { taskId: "task-1", taskType: "activity" as const, scope: { kind: "reply" as const }, status: "running" as const, timedRunId: "run-1", trigger: "manual" as const, completed: 0, total: 1, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  store.set(siteDataProgressAtom, progress);
  const response: BackgroundResponse<StopActivityRefreshResult> = { ok: true, data: {
    state: { ...initial, settings: { ...initial.settings, timedActivityRefreshEnabled: false } },
    session: defaultTimedActivityRefreshSession(), progress: { ...progress, status: "cancelled", retiredReason: "user_cancelled" },
    stopped: true, message: "已停止打捞，自动捞料已关闭"
  } };
  return { store, initial, response };
}

describe("stop activity state synchronization", () => {
  it("does not claim success on a hung command, allows retry, and ignores its late reply", async () => {
    vi.useFakeTimers();
    const { store, response } = setup();
    let late!: (value: typeof response) => void;
    const sendMessage = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { late = resolve; })).mockResolvedValueOnce(response);
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    const pending = store.set(stopActivityRefreshAtom, { runId: "run-1" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toEqual({ ok: false, error: "后台未响应，尚未确认停止" });
    expect(store.get(siteDataProgressAtom)?.status).toBe("running");
    await store.set(stopActivityRefreshAtom, { runId: "run-1" });
    expect(store.get(appStateAtom).settings.timedActivityRefreshEnabled).toBe(false);
    expect(store.get(siteDataProgressAtom)?.status).toBe("cancelled");
    store.set(timedActivityRefreshSessionAtom, { ...defaultTimedActivityRefreshSession(), activeRunId: "run-2" });
    late(response); await Promise.resolve();
    expect(store.get(timedActivityRefreshSessionAtom).activeRunId).toBe("run-2");
  });

  it("ignores an old refresh response after stop and preserves newly enabled settings", async () => {
    const { store, initial, response } = setup();
    let oldRefresh!: (value: unknown) => void;
    vi.stubGlobal("chrome", { runtime: { sendMessage: vi.fn((command) => command.type === "stopActivityRefresh" ? Promise.resolve(response) : new Promise((resolve) => { oldRefresh = resolve; })) } });
    const refresh = store.set(refreshFriendActivityForTimedRunAtom, { kind: "reply" }, "run-1", "manual");
    await store.set(stopActivityRefreshAtom, { runId: "run-1" });
    const newer = { ...store.get(appStateAtom), settings: { ...initial.settings, timedActivityRefreshIntervalMinutes: 7 } };
    store.set(appStateAtom, newer);
    store.set(timedActivityRefreshSessionAtom, { ...defaultTimedActivityRefreshSession(), activeRunId: "run-2" });
    oldRefresh({ ok: true, data: initial }); await refresh;
    expect(store.get(appStateAtom)).toBe(newer);
    expect(store.get(loadingAtom)).toBe(false);
  });
});
