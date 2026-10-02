import { deriveTimedActivityRefreshScopes, planActivityRefreshTargets } from "../domain/activityRefresh";
import type { AppState, BeginDredgeRunResult, DredgeRunOutcome, SiteDataTaskTrigger } from "../shared/types";
import type { TimedActivityRefreshSession, TimedActivityRefreshSessionPatch } from "../storage/timedActivityRefreshSessionStorage";

interface Dependencies {
  loadState(): Promise<AppState>;
  loadSession(): Promise<TimedActivityRefreshSession>;
  patchSession(patch: TimedActivityRefreshSessionPatch): Promise<TimedActivityRefreshSession>;
  claim(surfaceId: string): Promise<TimedActivityRefreshSession>;
  isRequestRunning(): boolean;
  retire(runId: string): void;
}

/** Only registration and storage mutations enter this queue; fetches run outside it. */
export function createDredgeRunCoordinator(deps: Dependencies) {
  let tail: Promise<unknown> = Promise.resolve();
  let active: { id: string; surfaceId: string } | undefined;
  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(work);
    tail = result.catch(() => undefined);
    return result;
  }
  async function reconcile() {
    let session = await deps.loadSession();
    if (session.activeRunId && (active?.id !== session.activeRunId || !session.visibleSurfaces[active.surfaceId])) {
      deps.retire(session.activeRunId);
      active = undefined;
      session = await deps.patchSession({ activeRunId: undefined, pendingDue: false });
    }
    if (!session.activeRunId) active = undefined;
    return session;
  }
  async function assertIdle() {
    const session = await reconcile();
    if (session.activeRunId || deps.isRequestRunning()) throw new Error("整轮打捞正在进行，请完成后再切换规则。");
  }
  async function begin(surfaceId: string, trigger: SiteDataTaskTrigger): Promise<BeginDredgeRunResult> {
    const previous = await reconcile();
    if (previous.activeRunId || deps.isRequestRunning()) throw new Error("已有刷新正在进行。");
    const stateBeforeClaim = await deps.loadState();
    if (trigger === "timed" && !stateBeforeClaim.settings.timedActivityRefreshEnabled) throw new Error("自动捞料已关闭。");
    if (trigger === "timed" && previous.pausedReason) throw new Error(previous.pausedMessage ?? "自动捞料已暂停。");
    if (trigger === "manual") await deps.patchSession({ pausedReason: undefined, pausedMessage: undefined, lastFailureAt: undefined });
    const claimed = await deps.claim(surfaceId);
    if (claimed.controllerSurfaceId !== surfaceId || !claimed.controllerHeartbeatAt) {
      if (trigger === "manual") await deps.patchSession({ pausedReason: previous.pausedReason, pausedMessage: previous.pausedMessage, lastFailureAt: previous.lastFailureAt });
      throw new Error(!claimed.visibleSurfaces[surfaceId] ? "插件侧栏还没准备好，请稍后再试。" : "另一个插件侧栏正在打捞，请稍后再试。");
    }
    const state = await deps.loadState();
    if (trigger === "timed" && !state.settings.timedActivityRefreshEnabled) {
      await deps.patchSession({ controllerSurfaceId: undefined, controllerHeartbeatAt: undefined, controllerClaimedAt: undefined });
      throw new Error("自动捞料已关闭。");
    }
    const scopes = deriveTimedActivityRefreshScopes(state, state.settings.timedActivityRefreshScopeMode)
      .filter((scope) => planActivityRefreshTargets(state, scope).some((target) => target.steps.length > 0));
    const startedAt = new Date().toISOString();
    if (scopes.length === 0) {
      const session = await deps.patchSession({
        enabledAt: claimed.enabledAt ?? startedAt, lastScopeMode: state.settings.timedActivityRefreshScopeMode,
        noTargetAt: startedAt, noTargetMessage: "没有可请求对象", pendingDue: false,
        nextDueAt: new Date(Date.now() + state.settings.timedActivityRefreshIntervalMinutes * 60_000).toISOString()
      });
      return { scopes, state, session };
    }
    const runId = `timed-activity:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const session = await deps.patchSession({
      activeRunId: runId, enabledAt: claimed.enabledAt ?? startedAt, lastStartedAt: startedAt,
      lastScopeMode: state.settings.timedActivityRefreshScopeMode, pendingDue: false,
      pausedReason: undefined, pausedMessage: undefined, noTargetAt: undefined, noTargetMessage: undefined
    });
    active = { id: runId, surfaceId };
    return { runId, startedAt, scopes, state, session };
  }
  async function finish(runId: string, outcome: DredgeRunOutcome, message?: string, reason?: TimedActivityRefreshSession["pausedReason"]) {
    const session = await reconcile();
    if (session.activeRunId !== runId) return session;
    const state = await deps.loadState();
    const now = new Date().toISOString();
    const patch: TimedActivityRefreshSessionPatch = { activeRunId: undefined, pendingDue: false };
    if (outcome === "success") Object.assign(patch, {
      lastFinishedAt: now, nextDueAt: new Date(Date.now() + state.settings.timedActivityRefreshIntervalMinutes * 60_000).toISOString(),
      pausedReason: undefined, pausedMessage: undefined, noTargetMessage: undefined
    });
    if (outcome === "failure") Object.assign(patch, { lastFailureAt: now, pausedReason: reason ?? "unavailable", pausedMessage: message ?? "打捞异常中断。" });
    if (outcome === "busy") Object.assign(patch, { nextDueAt: new Date(Date.now() + 15_000).toISOString(), pendingDue: true });
    deps.retire(runId);
    const next = await deps.patchSession(patch);
    active = undefined;
    return next;
  }
  async function assertActive(runId: string) {
    if ((await reconcile()).activeRunId !== runId) throw new Error("本次打捞已停止，较早的任务结果已丢弃。");
  }
  return { serialize, reconcile, assertIdle, begin, finish, assertActive };
}
