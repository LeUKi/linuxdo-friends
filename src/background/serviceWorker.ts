import { ActivityRequestError, activityRequestFailure, runActivityRequest } from "../shared/activityRequest";
import { createDredgeRunCoordinator } from "./dredgeRunCoordinator";
import { createAvatarCacheService } from "./avatars";
import { createAvatarRequester } from "./avatarRequest";
import { fetchEmojiCatalog } from "../api/emojiCatalog";
import { validateCachedAvatar } from "../api/avatarImage";
import { getBundledEmojiByUrl } from "../domain/bundledEmoji";
import { emojiCatalogWithBundledFallback } from "../domain/emojiCatalogView";
import { createEmojiImageRequester } from "./emojiImageRequest";
import { createEmojiImageService, EMOJI_IMAGE_ALARM } from "./emojiImages";
import { emojiImageStore } from "../storage/emojiImageStorage";
import { assertCachedEmojiImageSender, getCachedEmojiImage } from "./cachedEmojiImage";
import { EMOJI_RESOURCE_CHANGED_MESSAGE, selectEmojiResourceChanges } from "../storage/emojiResourceEvents";
import { loadEmojiImageProgress, saveEmojiImageProgress } from "../storage/emojiImageProgressStorage";
import { createEmojiCatalogService, EMOJI_CATALOG_ALARM } from "./emojiCatalog";
import { loadEmojiCatalog, saveEmojiCatalog } from "../storage/emojiCatalogStorage";
import { createRefreshAdapter } from "../api/refreshAdapter";
import { sortActivityItems } from "../domain/activity";
import { avatarTargets, normalizeAvatarUrl } from "../domain/avatar";
import { sendLaoFindsTelegramNotifications, sendTelegramMessage, type LaoFindsNotificationSource } from "../domain/telegramNotify";
import {
  applyScopedActivityRefresh,
  clearActivityNewFlags,
  deriveTimedActivityRefreshScopes,
  latestActivityRefreshAt,
  normalizeActivityRefreshScope,
  normalizeRefreshTargets,
  planActivityRefreshTargets,
  type ActivityRequestStep
} from "../domain/activityRefresh";
import { defaultAppState } from "../domain/defaultState";
import {
  CLOUD_SAVE_APP_ID,
  buildBrowserCodeAuthStartUrl,
  cloudAuthExchangeUrl,
  cloudAuthCompleteUrlPattern,
  cloudConfigSlotUrl,
  cloudConfigStatusFromError,
  parseCloudAuthExchangePayload,
  parseCloudConfigPayload,
  sanitizeCloudErrorMessage,
  summarizeCloudConfigPayload
} from "../domain/cloudConfig";
import { applyConfigImport, createConfigExport, createConfigFingerprint, parseConfigImportJson } from "../domain/configTransfer";
import { addFriendFromKnownUser, addFriendFromProfile, normalizeUsername, removeFriend, updateFriend, upsertFollowedUser, upsertFriendProfile } from "../domain/friends";
import {
  archiveLaoFindsItem,
  clearLaoFindsItems,
  collectLaoFindsItems,
  deleteLaoFindsItem,
  markLaoFindsItemRead,
  removeDredgeRule,
  resetLaoFindsStartedAt,
  upsertDredgeRule
} from "../domain/laoFinds";
import { mergeRequestStatsDelta, recordRequestAttempts } from "../domain/requestStats";
import {
  defaultUpdateCheckState,
  GITHUB_LATEST_RELEASE_API,
  GITHUB_LATEST_RELEASE_API_MIRROR,
  isUpdateCheckCacheFresh,
  updateCheckFailureState,
  updateCheckStateFromRelease
} from "../domain/versionCheck";
import { isBackgroundCommand } from "../messages/contracts";
import { base64urlFromBytes, sha256Base64url } from "../shared/crypto";
import { DATA_CONSENT_REQUIRED_MESSAGE, hasDataConsent, requireDataConsent } from "../shared/dataConsent";
import { PAGE_SCRIPT_HEARTBEAT_FRESH_MS, PAGE_SCRIPT_HEARTBEAT_STALE_MS, isFreshReadyPageScriptHeartbeat } from "../shared/pageScriptStatus";
import { nowIso } from "../shared/time";
import type {
  ActivityItem,
  ActivityRefreshKind,
  ActivityKindFilter,
  ActivityRefreshScope,
  ActivityRefreshTaskProgress,
  AppState,
  BackgroundCommand,
  BackgroundResponse,
  CloudAuthState,
  CloudArchiveLocalStateResult,
  CloudConfigBackupResult,
  CloudConfigBindResult,
  CloudConfigClearBindingResult,
  CloudConfigOperationResult,
  CloudConfigRestoreResult,
  CloudConfigStatusResult,
  CloudConfigStatus,
  ContentScriptActivityResponse,
  ContentScriptAvatarResponse,
  ContentScriptCurrentAccountResponse,
  ContentScriptEmojiResponse,
  ContentScriptFollowingResponse,
  ContentScriptNavigationResponse,
  ContentScriptHeartbeatMessage,
  ContentScriptProfileResponse,
  LaoFindsItem,
  PageRepairResult,
  PageScriptHeartbeat,
  PageScriptStatusSnapshot,
  ProfileRefreshTaskProgress,
  RefreshResult,
  RequestStatsFamily,
  SiteDataTaskTrigger,
  SiteDataTaskProgress,
  UpdateCheckState,
  Username
} from "../shared/types";
import {
  clearCloudAuth,
  configureCloudAuthStorageAccess,
  loadCloudAuth,
  saveCloudAuth,
  toPublicCloudBinding,
  updateCloudAuth
} from "../storage/cloudAuthStorage";
import { PAGE_SCRIPT_STATUS_STORAGE_KEY, savePageScriptStatusState } from "../storage/pageScriptStatusStorage";
import {
  isStaleRunningSiteDataProgress,
  SITE_DATA_PROGRESS_STORAGE_KEY,
  saveSiteDataProgressState,
  loadSiteDataProgressState
} from "../storage/siteDataProgressStorage";
import {
  claimTimedActivityRefreshController,
  registerTimedActivityRefreshSurface,
  unregisterTimedActivityRefreshSurface,
  invalidateTimedActivityNoTargetSessionState,
  loadTimedActivityRefreshSessionState,
  patchTimedActivityRefreshSessionState
} from "../storage/timedActivityRefreshSessionStorage";
import { loadState, saveState, ensureStateMigration, DREDGE_RULE_MIGRATION_BACKUP_STORAGE_KEY } from "../storage/storage";
import { UPDATE_CHECK_STORAGE_KEY, loadUpdateCheckState, saveUpdateCheckState } from "../storage/updateCheckStorage";
import { allUiSceneStorageKeys } from "../storage/uiSceneStorage";

interface ActiveSiteDataTask {
  taskId: string;
  generation: number;
  trigger?: SiteDataTaskTrigger;
  timedRunId?: string;
  promise: Promise<BackgroundResponse>;
  controller: AbortController;
  progress?: SiteDataTaskProgress;
}

type SiteDataTaskContext = Pick<ActiveSiteDataTask, "taskId" | "generation" | "trigger" | "timedRunId" | "controller">;
type SiteDataTaskOwnership = Pick<ActiveSiteDataTask, "trigger" | "timedRunId">;
type RequestStatsCounter = ReturnType<typeof createRequestStatsCounter>;

let activeSiteDataTask: ActiveSiteDataTask | null = null;
const notificationControllers = new Map<string, AbortController>();
let activeUpdateCheck: Promise<UpdateCheckState> | null = null;
let lastSiteDataProgress: SiteDataTaskProgress | null = null;
let stateWriteGeneration = 0;
const dredgeRuns = createDredgeRunCoordinator({
  loadState,
  loadSession: loadTimedActivityRefreshSessionState,
  patchSession: patchTimedActivityRefreshSessionState,
  claim: claimTimedActivityRefreshController,
  isRequestRunning: () => { releaseStaleActiveSiteDataTask(); return Boolean(activeSiteDataTask); },
  retire: retireDredgeRunTask
});
const pageScriptHeartbeats = new Map<number, PageScriptHeartbeat>();
const pageScriptRepairs = new Map<number, Promise<PageRepairResult>>();
const pageNavigationRevisions = new Map<number, number>();
const pendingPageRecovery = new Set<number>();
const PAGE_SCRIPT_PROBE_TIMEOUT_MS = 2_000;
let activePageScriptTabId: number | undefined;
let resettingAvatars = false;
const CLOUD_AUTH_VERIFIER_STORAGE_KEY = "linuxdoFriendsCloudAuthVerifier";
const CLOUD_AUTH_WINDOW_STORAGE_KEY = "linuxdoFriendsCloudAuthWindowId";
const DREDGE_RUN_LEASE_ALARM = "linuxdoFriends.dredgeRunLease";
const REQUEST_STATS_AUTO_SYNC_ALARM_NAME = "linuxdoFriends.requestStatsAutoSync";
const REQUEST_STATS_AUTO_SYNC_PERIOD_MINUTES = 24 * 60;
const LAO_FINDS_NOTIFICATION_ID_PREFIX = "linuxdoFriends.laoFinds.";
const TARGET_BROWSER = __TARGET_BROWSER__;

let activeAppCommands = 0;
const emojiConcurrentCommands = new Set<BackgroundCommand["type"]>([
  "getState", "getSiteDataProgress", "getPageScriptStatus", "getUpdateCheck", "getCloudArchiveLocalState",
  "exportConfig", "openOptionsPage", "openSidePanel", "openLinuxDoHome", "openActivityLink", "activateLinuxDoPageTab", "repairLinuxDoPageScript",
  "sessionStorageGet", "sessionStorageSet", "sessionStorageRemove", "cacheAvatars"
]);
let stateMigrationReady = ensureStateMigration();
void stateMigrationReady.catch(() => undefined);
let resettingEmojiImages = false;
const requestEmojiImage = createEmojiImageRequester({
  candidateTabIds: linuxDoTabCandidateIds,
  sendMessage: (tabId, command) => chrome.tabs.sendMessage(tabId, command)
});
const requestAvatarImage = createAvatarRequester({
  candidateTabIds: async () => (await linuxDoTabCandidateIds()).filter((id) => pageScriptHeartbeats.get(id)?.status !== "challenge"),
  sendMessage: (tabId, command) => chrome.tabs.sendMessage(tabId, command)
});
const avatarCacheService = createAvatarCacheService({
  loadState,
  request: requestAvatarImage,
  validateCache: validateCachedAvatar,
  canRequest: () => !resettingAvatars && pageScriptStatusSnapshot().status !== "challenge",
  pageReady: () => pageScriptStatusSnapshot().status === "connected",
  commit: commitAvatarCacheResponse
});
const emojiImages = createEmojiImageService({
  catalog: async () => emojiCatalogWithBundledFallback(await loadEmojiCatalog()),
  isBundled: (url) => Boolean(getBundledEmojiByUrl(url)),
  loadProgress: loadEmojiImageProgress,
  saveProgress: saveEmojiImageProgress,
  store: emojiImageStore,
  fetchImage: requestEmojiImage,
  schedule: async (when) => { await chrome.alarms?.create(EMOJI_IMAGE_ALARM, { when }); },
  cancelSchedule: async () => { await chrome.alarms?.clear(EMOJI_IMAGE_ALARM); }
});
const emojiCatalog = createEmojiCatalogService({
  load: loadEmojiCatalog,
  save: saveEmojiCatalog,
  request: () => fetchEmojiCatalog(),
  requestFromPage: requestEmojiCatalogFromPage,
  isBusy: () => activeAppCommands > 0 || activeSiteDataTask !== null,
  recordAttempts: async (attemptedAts) => {
    if (!attemptedAts.length) return;
    await dredgeRuns.serialize(async () => {
      let state = await loadState();
      for (const at of attemptedAts) state = recordRequestAttempts(state, { family: "emoji", count: 1, at: new Date(at) });
      await saveState(state);
    });
  },
  schedule: async (when) => { await chrome.alarms?.create(EMOJI_CATALOG_ALARM, { when }); },
  requestStarted: async () => { if (!resettingEmojiImages) await emojiImages.catalogStarted(); },
  updated: async (catalog) => {
    if (resettingEmojiImages) return;
    if (catalog.lastError) await emojiImages.catalogFailed(catalog.lastError);
    await emojiImages.start();
  }
});
registerEmojiCatalogListeners();
void stateMigrationReady.then(reconcileEmojiCaches).catch(() => undefined);

async function reconcileEmojiCaches() {
  if (resettingEmojiImages) return;
  await Promise.all([emojiCatalog.reconcile(), emojiImages.reconcile()]);
}

function registerEmojiCatalogListeners() {
  chrome.alarms?.onAlarm?.addListener?.((alarm) => {
    if (alarm.name === DREDGE_RUN_LEASE_ALARM) {
      void stateMigrationReady.then(() => dredgeRuns.serialize(async () => {
        if ((await dredgeRuns.reconcile()).activeRunId) await chrome.alarms?.create(DREDGE_RUN_LEASE_ALARM, { when: Date.now() + 31_000 });
      })).catch(() => undefined);
    }
    if (alarm.name === EMOJI_CATALOG_ALARM) {
      void stateMigrationReady.then(() => emojiCatalog.refresh({ pageReady: freshReadyHeartbeats().length > 0 })).catch(() => undefined);
    }
    if (alarm.name === EMOJI_IMAGE_ALARM && !resettingEmojiImages) {
      void stateMigrationReady.then(() => emojiImages.start({ pageReady: freshReadyHeartbeats().length > 0 })).catch(() => undefined);
    }
  });
  chrome.runtime?.onStartup?.addListener?.(() => {
    void stateMigrationReady.then(reconcileEmojiCaches).catch(() => undefined);
  });
}

async function sendExtractEmojisMessage(tabId: number): Promise<ContentScriptEmojiResponse> {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: "linuxdoFriends.extractEmojis" }) as ContentScriptEmojiResponse | undefined;
    return response ?? { ok: false, reason: "unavailable", error: "页面脚本暂不可用。" };
  } catch {
    return { ok: false, reason: "unavailable", error: "页面脚本暂不可用。" };
  }
}

async function requestEmojiCatalogFromPage(): Promise<ContentScriptEmojiResponse | null> {
  for (const tabId of await linuxDoTabCandidateIds()) {
    const response = await sendExtractEmojisMessage(tabId);
    if (response.ok || response.reason !== "unavailable") return response;
  }
  return null;
}

configureLocalStorageAccess();
configureSidePanelAction();
registerSessionStorageBroadcast();
registerEmojiResourceBroadcast();
registerActiveTabListeners();
registerRequestStatsAutoSyncAlarmListeners();
registerLaoFindsNotificationClickListener();
void stateMigrationReady.then(() => reconcileRequestStatsAutoSyncAlarm()).catch(() => {
  // Alarm reconciliation is best-effort and must not block the service worker.
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (isContentScriptHeartbeatMessage(message)) {
    const response = handlePageHeartbeat(message, sender);
    sendResponse(response);
    return false;
  }
  void handleMessage(message, sender).then(sendResponse);
  return true;
});


function registerLaoFindsNotificationClickListener(): void {
  try {
    chrome.notifications?.onClicked?.addListener?.((notificationId) => {
      if (!notificationId.startsWith(LAO_FINDS_NOTIFICATION_ID_PREFIX)) return;
      void openOptionsPage("#lao-finds").catch(() => undefined);
    });
  } catch {
    // Browser local notifications are best-effort and may be unavailable in tests or older surfaces.
  }
}

async function sendLaoFindsBrowserNotification({
  count,
  source
}: {
  count: number;
  source: LaoFindsNotificationSource;
}): Promise<void> {
  if (count <= 0 || !chrome.notifications?.create) return;
  const sourceLabel = source === "timed" ? "自动捞料" : "手动打捞";
  const notificationId = `${LAO_FINDS_NOTIFICATION_ID_PREFIX}${Date.now()}`;
  try {
    await chrome.notifications.create(notificationId, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
      title: "佬有料有新收录",
      message: `${sourceLabel}新增 ${count} 条，点击查看佬有料。`,
      priority: 1
    });
  } catch {
    // Local browser notifications are an optional Chrome surface; Telegram delivery should still proceed.
  }
}

function configureSidePanelAction() {
  try {
    if (TARGET_BROWSER === "chrome" && chrome.sidePanel?.setPanelBehavior) {
      void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      return;
    }
    const sidebarAction = firefoxSidebarAction();
    if (sidebarAction?.open) {
      chrome.action?.onClicked?.addListener?.(() => {
        void sidebarAction.open().catch(() => undefined);
      });
    }
  } catch {
    // Some test and non-Chrome environments expose only a subset of extension APIs.
  }
}

function configureLocalStorageAccess() {
  void configureCloudAuthStorageAccess().catch(() => {
    // Older and test Chrome surfaces may not expose local storage access levels.
  });
}

async function handleMessage(message: unknown, sender: chrome.runtime.MessageSender): Promise<BackgroundResponse> {
  if (!isBackgroundCommand(message)) {
    return { ok: false, error: "未知命令。", reason: "unknown_command" };
  }
  try {
    // Browser gesture APIs must run in the message listener's original call stack.
    if (message.type === "openSidePanel") return ok(await openSidePanel(sender));
    if (message.type === "resetExtension") await stateMigrationReady.catch(() => undefined);
    else await stateMigrationReady;
    if (message.type === "stopActivityRefresh" || (message.type === "updateSettings" && message.settings.timedActivityRefreshEnabled === false)) return await dispatch(message, sender);
    if (message.type === "getEmojiCatalog") return ok(emojiCatalogWithBundledFallback(await emojiCatalog.get()));
    if (message.type === "refreshEmojiCatalog") return ok(emojiCatalogWithBundledFallback(await emojiCatalog.refresh({ force: message.force })));
    if (["getCachedEmojiImage", "getEmojiImageProgress", "prioritizeEmojiImages", "startEmojiImageCache", "retryEmojiImageCache", "pauseEmojiImageCache", "clearEmojiImageCache"].includes(message.type)) {
      return await dispatch(message, sender);
    }
    const writesAppState = !emojiConcurrentCommands.has(message.type);
    if (writesAppState && message.type !== "resetExtension") await emojiCatalog.active;
    if (writesAppState) activeAppCommands += 1;
    try { return await dispatch(message, sender); }
    finally { if (writesAppState) activeAppCommands -= 1; }
  } catch (error) {
    const failure = activityRequestFailure(error, "direct_fetch");
    return { ok: false, error: failure?.message ?? (error instanceof Error ? error.message : "操作失败。"), ...(failure ? { reason: failure.reason } : {}) };
  }
}

async function dispatch(command: Exclude<BackgroundCommand, { type: "openSidePanel" }>, sender: chrome.runtime.MessageSender): Promise<BackgroundResponse> {
  switch (command.type) {
    case "stopActivityRefresh":
      return ok(await dredgeRuns.serialize(() => stopActivityRefresh(command)));
    case "setDredgeRuleEnabled":
      return ok(await dredgeRuns.serialize(async () => {
        await dredgeRuns.assertIdle();
        return updateTimedActivityTargetInputs((state) => {
          const rule = state.dredgeRules.find((candidate) => candidate.id === command.id);
          if (!rule) throw new Error("该打捞规则已不存在，请刷新列表。");
          return rule.enabled === command.enabled ? state : upsertDredgeRule(state, { id: command.id, enabled: command.enabled });
        });
      }));
    case "beginDredgeRun": {
      const begun = await dredgeRuns.serialize(() => dredgeRuns.begin(command.surfaceId, command.trigger));
      if (begun.runId) {
        try { await chrome.alarms?.create(DREDGE_RUN_LEASE_ALARM, { when: Date.now() + 31_000 }); }
        catch { /* Session messages also reconcile leases; always return a registered run to its owner. */ }
      }
      return ok(begun);
    }
    case "finishDredgeRun":
      return ok(await dredgeRuns.serialize(() => dredgeRuns.finish(command.runId, command.outcome, command.message, command.reason)));
    case "timedActivitySession":
      return ok(await dredgeRuns.serialize(async () => {
        if (command.operation === "register") {
          await dredgeRuns.reconcile();
          return registerTimedActivityRefreshSurface(command.surfaceId, "side-panel");
        }
        if (command.operation === "unregister") {
          const before = await loadTimedActivityRefreshSessionState();
          if (before.controllerSurfaceId === command.surfaceId && before.activeRunId) await dredgeRuns.finish(before.activeRunId, "cancel");
          return unregisterTimedActivityRefreshSurface(command.surfaceId);
        }
        if (command.operation === "claim") return claimTimedActivityRefreshController(command.surfaceId);
        if (command.operation === "read") return dredgeRuns.reconcile();
        if (command.operation === "patch") return patchTimedActivityRefreshSessionState(command.patch);
        return loadTimedActivityRefreshSessionState();
      }));
    case "getCachedEmojiImage":
      assertCachedEmojiImageSender(sender);
      if (resettingEmojiImages) return { ok: false, error: "正在重置插件，请稍后读取图片。" };
      return ok(await getCachedEmojiImage(command, emojiImageStore));
    case "getEmojiCatalog":
      return ok(emojiCatalogWithBundledFallback(await emojiCatalog.get()));
    case "refreshEmojiCatalog":
      return ok(emojiCatalogWithBundledFallback(await emojiCatalog.refresh({ force: command.force })));
    case "prioritizeEmojiImages":
      if (!resettingEmojiImages) await emojiImages.prioritize(command.urls);
      return ok(null);
    case "getEmojiImageProgress":
      return ok(await emojiImages.get());
    case "startEmojiImageCache":
    case "retryEmojiImageCache":
    case "pauseEmojiImageCache":
    case "clearEmojiImageCache": {
      if (resettingEmojiImages) return { ok: false, error: "正在重置插件，请稍后操作。" };
      if (command.type === "pauseEmojiImageCache") return ok(await emojiImages.pause());
      if (command.type === "clearEmojiImageCache") return ok(await emojiImages.clear());
      const progress = await emojiImages.start({ manual: true, retryFailed: command.type === "retryEmojiImageCache" });
      if (progress.phase === "catalog") void emojiCatalog.refresh({ force: true }).catch(() => undefined);
      return ok(progress);
    }
    case "sessionStorageGet":
      assertContentScriptSessionSender(sender);
      return ok(await chrome.storage.session.get(command.keys));
    case "sessionStorageSet":
      assertContentScriptSessionSender(sender);
      await chrome.storage.session.set(command.values);
      return ok(null);
    case "sessionStorageRemove":
      assertContentScriptSessionSender(sender);
      await chrome.storage.session.remove(command.keys);
      return ok(null);
    case "getState":
      return ok(await loadState());
    case "identifyCurrentAccount":
      return ok(await identifyCurrentAccount());
    case "seedFollowedUser":
      return ok(await updateAppState((state) => upsertFollowedUser(state, { ...command.user, source: "manual" })));
    case "lookupFriendProfile":
      return lookupFriendProfileWithFallback(command.username);
    case "addFriendFromKnownUser":
      return ok(await updateTimedActivityTargetInputs((state) => addFriendFromKnownUser(state, command.user, command.profile)));
    case "addFriendByProfile": {
      const beforeSignature = timedActivityTargetSignature(await loadState());
      const response = await runStandaloneSiteDataTask(() => refreshState((state) => addFriendByProfileWithFallback(state, command.username)));
      if (response.ok) {
        const responseState = response.data as AppState;
        if (timedActivityTargetSignature(responseState) !== beforeSignature) {
          await invalidateTimedActivityNoTargetSessionStateIfTargetable(responseState);
        }
      }
      return response;
    }
    case "removeFriend":
      return ok(await updateTimedActivityTargetInputs((state) => removeFriend(state, command.username)));
    case "updateFriend": {
      const username = normalizeUsername(command.username);
      const applyUpdate = (state: AppState) => {
        if (!state.friends[username]) throw new Error("该用户已不在佬朋友中。");
        return updateFriend(state, username, command.patch);
      };
      const nextState =
        command.patch.activityKinds === undefined
          ? await updateAppState(applyUpdate)
          : await updateTimedActivityTargetInputs(applyUpdate);
      if (!nextState.friends[username]) {
        return { ok: false, error: "该用户已不在佬朋友中。" };
      }
      return ok(nextState);
    }
    case "syncFollowedUsers":
      return runStandaloneSiteDataTask(() => refreshState(syncFollowedUsersWithFallback));
    case "refreshFriendProfiles":
      return runStandaloneSiteDataTask(() => refreshState((state) => refreshFriendProfilesWithFallback(state, command.usernames)));
    case "refreshFriendActivity": {
      const ownership = siteDataTaskOwnershipFromCommand(command);
      const start = () => runSiteDataTask((taskContext) =>
        refreshState((state) => refreshFriendActivityWithFallback(state, command.scope ?? { kind: "all", usernames: command.usernames }, taskContext)), ownership);
      if (!command.timedRunId) return runStandaloneSiteDataTask((taskContext) =>
        refreshState((state) => refreshFriendActivityWithFallback(state, command.scope ?? { kind: "all", usernames: command.usernames }, taskContext)), ownership);
      const { response } = await dredgeRuns.serialize(async () => {
        await dredgeRuns.assertActive(command.timedRunId!);
        return { response: start() };
      });
      return response;
    }
    case "upsertDredgeRule":
      return ok(await updateTimedActivityTargetInputs((state) => upsertDredgeRule(state, command.rule)));
    case "removeDredgeRule":
      return ok(await updateTimedActivityTargetInputs((state) => removeDredgeRule(state, command.id)));
    case "resetLaoFindsStartedAt":
      return ok(await updateAppState((state) => resetLaoFindsStartedAt(state)));
    case "completeRuleDerivedLaoFindsDredge": {
      const prepared = await dredgeRuns.serialize(async () => {
        if (command.runId) await dredgeRuns.assertActive(command.runId);
        const state = await loadState();
        return { state, notificationItems: completeRuleDerivedLaoFindsDredge(state, command.startedAt, command.scopes).notificationItems };
      });
      await sendBoundedLaoFindsNotifications(prepared.state, prepared.notificationItems, command.trigger, command.runId);
      return ok(await dredgeRuns.serialize(async () => {
        // Notifications are optional, but a user stop during delivery must not advance the start.
        if (command.runId && (await dredgeRuns.reconcile()).activeRunId !== command.runId) return loadState();
        return updateAppState((state) => completeRuleDerivedLaoFindsDredge(state, command.startedAt, command.scopes).state);
      }));
    }
    case "markLaoFindsItemRead":
      return ok(await updateAppState((state) => markLaoFindsItemRead(state, command.id, command.read)));
    case "archiveLaoFindsItem":
      return ok(await updateAppState((state) => archiveLaoFindsItem(state, command.id, command.archived)));
    case "deleteLaoFindsItem":
      return ok(await updateAppState((state) => deleteLaoFindsItem(state, command.id)));
    case "clearLaoFindsItems":
      return ok(await updateAppState(clearLaoFindsItems));
    case "cacheAvatars":
      await avatarCacheService.enqueue(command.usernames);
      return ok(await loadState());
    case "getSiteDataProgress":
      return ok(currentSiteDataProgress());
    case "getPageScriptStatus":
      await refreshActivePageScriptTabFromChrome();
      return ok(pageScriptStatusSnapshot());
    case "getUpdateCheck":
      return ok(await loadUpdateCheckState(installedVersion()));
    case "checkForUpdates":
      return ok(await checkForUpdates(command.force === true));
    case "getCloudArchiveLocalState":
      return ok(await getCloudArchiveLocalState());
    case "getCloudConfigStatus":
      return ok(await runCloudCommand(getCloudConfigStatus));
    case "bindCloudSave":
      return ok(await runCloudCommand(bindCloudSave));
    case "cloudSaveExchangeCode":
      assertCloudSaveCompleteSender(sender);
      return ok(await runCloudCommand(() => exchangeCloudSaveCode(command.code)));
    case "backupCloudConfig":
      return ok(await runCloudCommand(backupCloudConfig));
    case "restoreCloudConfig":
      return ok(await runCloudCommand(restoreCloudConfig));
    case "clearCloudBinding":
      await clearCloudAuth();
      await clearCloudAuthHandshake();
      await reconcileRequestStatsAutoSyncAlarm();
      return ok({ binding: { bound: false }, message: "已断开云存档绑定。" } satisfies CloudConfigClearBindingResult);
    case "repairLinuxDoPageScript":
      return ok(await repairLinuxDoPageScript(command.tabId));
    case "activateLinuxDoPageTab":
      return ok(await activateLinuxDoPageTab(command.tabId));
    case "openOptionsPage":
      return ok(await openOptionsPage(command.hash));
    case "openLinuxDoHome":
      return ok(await openLinuxDoHome());
    case "openActivityLink":
      return ok(await openActivityLink(command.url));
    case "updateSettings":
      return ok(await dredgeRuns.serialize(() => updateSettings(command.settings)));
    case "exportConfig":
      return ok(createConfigExport(await loadState()));
    case "importConfig":
      return ok(await importConfig(command.json));
    case "clearCache":
      return ok(await clearCache());
    case "resetExtension":
      return ok(await resetExtension());
    case "testTelegramNotification": {
      await requireDataConsent("telegram");
      const telegramCredentials = command.credentials.kind === "draft"
        ? { botToken: command.credentials.botToken.trim(), chatId: command.credentials.chatId.trim() }
        : await loadSavedTelegramTestCredentials();
      if (!telegramCredentials.botToken || !telegramCredentials.chatId) {
        return { ok: false, error: "请先填写 Bot Token 和 Chat ID。" };
      }
      const telegramResult = await sendTelegramMessage(telegramCredentials.botToken, telegramCredentials.chatId, "🔔 佬朋友测试消息：Telegram 配置成功！");
      return telegramResult.ok ? ok("已发送测试消息。") : { ok: false, error: telegramResult.error };
    }
  }
}


async function loadSavedTelegramTestCredentials(): Promise<{ botToken?: string; chatId?: string }> {
  const testState = await loadState();
  return { botToken: testState.settings.telegramBotToken, chatId: testState.settings.telegramChatId };
}

async function importConfig(json: string): Promise<AppState> {
  const file = parseConfigImportJson(json);
  const currentState = await loadState();
  invalidateStateWriters();
  avatarCacheService.cancel();
  clearActiveSiteDataTask();
  const { state: next } = applyConfigImport(file, nowIso(), currentState);
  await saveState(next);
  await removeLocalStorageKeys([UPDATE_CHECK_STORAGE_KEY]);
  await removeSessionStorageKeys([SITE_DATA_PROGRESS_STORAGE_KEY, PAGE_SCRIPT_STATUS_STORAGE_KEY, ...allUiSceneStorageKeys]);
  await invalidateTimedActivityNoTargetSessionStateIfTargetable(next);
  await reconcileRequestStatsAutoSyncAlarm();
  pageScriptHeartbeats.clear();
  pendingPageRecovery.clear();
  activePageScriptTabId = undefined;
  lastSiteDataProgress = null;
  return next;
}

function completeRuleDerivedLaoFindsDredge(
  state: AppState,
  startedAt: string,
  completedScopes: ActivityRefreshScope[]
): { state: AppState; notificationItems: LaoFindsItem[] } {
  const expectedScopes = deriveTimedActivityRefreshScopes(state, "rules");
  if (expectedScopes.length === 0) {
    return { state, notificationItems: [] };
  }
  if (!activityRefreshScopesCover(expectedScopes, completedScopes)) {
    return {
      state: {
        ...state,
        lastSync: {
          ok: true,
          source: "manual",
          message: "打捞已完成，但打捞规则范围已变化，未更新打捞起点。",
          refreshedAt: nowIso()
        }
      },
      notificationItems: []
    };
  }
  return {
    state: resetLaoFindsStartedAt(state, startedAt),
    notificationItems: currentRunLaoFindsItems(state, startedAt)
  };
}

function activityRefreshScopesCover(expectedScopes: ActivityRefreshScope[], completedScopes: ActivityRefreshScope[]): boolean {
  return expectedScopes.every((expected) => completedScopes.some((completed) => activityRefreshScopeCovers(completed, expected)));
}

function activityRefreshScopeCovers(completed: ActivityRefreshScope, expected: ActivityRefreshScope): boolean {
  if (completed.kind !== "all" && completed.kind !== expected.kind) return false;
  if (!completed.usernames?.length) return true;
  if (!expected.usernames?.length) return false;
  const completedUsernames = new Set(completed.usernames);
  return expected.usernames.every((username) => completedUsernames.has(username));
}

function currentRunLaoFindsItems(state: AppState, startedAt: string): LaoFindsItem[] {
  const startedAtMs = Date.parse(startedAt);
  if (Number.isNaN(startedAtMs)) return [];
  return Object.values(state.laoFindsItems)
    .filter((item) => {
      const collectedAtMs = Date.parse(item.collectedAt);
      return !Number.isNaN(collectedAtMs) && collectedAtMs >= startedAtMs;
    })
    .sort((left, right) => Date.parse(left.collectedAt) - Date.parse(right.collectedAt));
}

async function sendBoundedLaoFindsNotifications(state: AppState, items: LaoFindsItem[], source: LaoFindsNotificationSource, runId?: string) {
  const controller = new AbortController();
  if (runId) {
    const registered = await dredgeRuns.serialize(async () => {
      if ((await dredgeRuns.reconcile()).activeRunId !== runId) return false;
      notificationControllers.set(runId, controller);
      return true;
    });
    if (!registered) return;
  }
  const before = lastSiteDataProgress;
  if (runId && before?.taskType === "activity" && before.timedRunId === runId && items.length) {
    const progress: ActivityRefreshTaskProgress = { ...before, status: "running", phase: "notifications", currentLabel: "发送收录通知",
      requestStartedAt: nowIso(), updatedAt: nowIso(), finishedAt: undefined };
    lastSiteDataProgress = progress;
    void saveSiteDataProgressState(progress);
    broadcastSiteDataProgress(progress);
  }
  try {
    await runActivityRequest((signal) => sendLaoFindsNotifications(state, items, source, signal), { signal: controller.signal, timeoutMs: 30_000 });
  } catch {
    // Collection is already committed. Optional notification failure must never roll it back.
  } finally {
    if (runId && notificationControllers.get(runId) === controller) {
      notificationControllers.delete(runId);
      const progress = lastSiteDataProgress;
      if (!controller.signal.aborted && progress?.timedRunId === runId && progress.phase === "notifications" && progress.status === "running") {
        const finished: SiteDataTaskProgress = { ...progress, status: "success", requestStartedAt: undefined, updatedAt: nowIso(), finishedAt: nowIso() };
        lastSiteDataProgress = finished;
        void saveSiteDataProgressState(finished);
        broadcastSiteDataProgress(finished);
      }
    }
  }
}

async function sendLaoFindsNotifications(state: AppState, items: LaoFindsItem[], source: LaoFindsNotificationSource, signal?: AbortSignal): Promise<void> {
  if (items.length === 0 || signal?.aborted) return;
  if (source === "manual" && !state.settings.laoFindsManualNotificationsEnabled) return;
  if (state.settings.laoFindsBrowserNotificationsEnabled) {
    await sendLaoFindsBrowserNotification({ count: items.length, source });
  }
  if (!signal?.aborted && state.settings.laoFindsTelegramNotificationsEnabled && (await hasDataConsent("telegram")) && !signal?.aborted) {
    await sendLaoFindsTelegramNotifications({
      botToken: state.settings.telegramBotToken,
      chatId: state.settings.telegramChatId,
      items,
      source,
      signal
    });
  }
}

async function identifyCurrentAccount(): Promise<AppState> {
  const generation = stateWriteGeneration;
  const current = await loadState();
  const result = (await identifyCurrentAccountFromExistingTab(current)) ?? (await identifyCurrentAccountDirect(current));
  const next = {
    ...result.state,
    lastSync: result.result
  };
  if (generation !== stateWriteGeneration) {
    return staleStateWriteResponse("已导入配置，较早的账号识别结果已丢弃。");
  }
  await saveState(next);
  return next;
}

async function identifyCurrentAccountFromExistingTab(state: AppState): Promise<{ state: AppState; result: RefreshResult } | null> {
  const response = await sendToAvailableLinuxDoTab(sendExtractCurrentAccountMessage);
  if (!response) return null;
  if (!response.ok) {
    return {
      state: applyContentRequestStats(state, "account", response),
      result: {
        ok: false,
        source: "existing_tab",
        reason: response.reason === "unavailable" ? "unavailable" : response.reason,
        message: response.error,
        refreshedAt: nowIso()
      }
    };
  }
  return {
    state: applyContentRequestStats(
      {
        ...state,
        currentAccount: { username: response.username, verifiedAt: nowIso(), source: "latest_header" }
      },
      "account",
      response
    ),
    result: {
      ok: true,
      source: "existing_tab",
      message: `已识别 @${response.username}。`,
      refreshedAt: nowIso()
    }
  };
}

async function identifyCurrentAccountDirect(state: AppState): Promise<{ state: AppState; result: RefreshResult }> {
  const counter = createRequestStatsCounter();
  const adapter = createRefreshAdapter(fetch, counter.record);
  const result = await adapter.identifyCurrentAccount(state);
  return { ...result, state: counter.apply(result.state) };
}

async function clearCache(): Promise<AppState> {
  resettingAvatars = true;
  try {
    await avatarCacheService.reset();
    await dredgeRuns.serialize(async () => undefined);
    const next = await updateAppState((state) => ({
      ...state,
      followedUsers: {},
      friendProfiles: {},
      activity: {},
      activityRefreshLedger: {},
      activityWatermarks: {},
      activityFeedWaterlineAt: undefined,
      laoFindsItems: {},
      avatarCache: {},
      lastSync: {
        ok: true,
        source: "manual",
        message: "已清理缓存，佬朋友和设置已保留。",
        refreshedAt: nowIso()
      }
    }));
    await removeSessionStorageKeys([SITE_DATA_PROGRESS_STORAGE_KEY]);
    lastSiteDataProgress = null;
    return next;
  } finally { resettingAvatars = false; }
}

async function resetExtension(): Promise<AppState> {
  invalidateStateWriters();
  resettingAvatars = true;
  try {
    await avatarCacheService.reset();
    await dredgeRuns.serialize(async () => undefined);
    resettingEmojiImages = true;
    let imageResetError: string | undefined;
    try {
      await emojiImages.pause();
      await emojiCatalog.reset();
      try { await emojiImages.reset(); }
      catch (error) { imageResetError = error instanceof Error ? error.message : "图片存储暂不可用"; }
      await chrome.alarms?.clear(EMOJI_IMAGE_ALARM);
    } finally { resettingEmojiImages = false; }
    clearActiveSiteDataTask();
    const next: AppState = {
      ...defaultAppState,
      lastSync: imageResetError ? {
        ok: false,
        reason: "unavailable",
        source: "manual",
        message: `已重置插件配置，但下载图片未能清理：${imageResetError}。可稍后使用“清空下载图片”重试。`,
        refreshedAt: nowIso()
      } : {
        ok: true,
        source: "manual",
        message: "已全量重置插件。",
        refreshedAt: nowIso()
      }
    };
    await saveState(next);
    stateMigrationReady = Promise.resolve();
    await removeLocalStorageKeys([UPDATE_CHECK_STORAGE_KEY, CLOUD_AUTH_VERIFIER_STORAGE_KEY, CLOUD_AUTH_WINDOW_STORAGE_KEY, DREDGE_RULE_MIGRATION_BACKUP_STORAGE_KEY]);
    await clearCloudAuth();
    await removeSessionStorageKeys([SITE_DATA_PROGRESS_STORAGE_KEY, PAGE_SCRIPT_STATUS_STORAGE_KEY, ...allUiSceneStorageKeys]);
    await invalidateTimedActivityNoTargetSessionStateIfTargetable(next);
    await reconcileRequestStatsAutoSyncAlarm();
    pageScriptHeartbeats.clear();
    pendingPageRecovery.clear();
    activePageScriptTabId = undefined;
    lastSiteDataProgress = null;
    return next;
  } finally { resettingAvatars = false; }
}

async function bindCloudSave(): Promise<CloudConfigBindResult> {
  await requireDataConsent("cloudSave");
  const verifier = randomCloudVerifier();
  const challenge = await sha256Base64url(verifier);
  await saveCloudAuthVerifier(verifier);
  const popup = await chrome.windows.create({
    url: buildBrowserCodeAuthStartUrl(challenge),
    type: "popup",
    width: 520,
    height: 720
  });
  await saveCloudAuthWindowId(popup?.id);
  return {
    binding: toPublicCloudBinding(await loadCloudAuth()),
    status: { state: "unchecked" },
    message: "已打开 linuxdo-cloud-save 登录窗口。",
    authWindowId: popup?.id
  };
}

async function runCloudCommand(command: () => Promise<CloudConfigOperationResult>): Promise<CloudConfigOperationResult> {
  try {
    return await command();
  } catch (error) {
    throw new Error(sanitizeCloudErrorMessage(error instanceof Error ? error.message : "云存档操作失败。"));
  }
}

async function exchangeCloudSaveCode(code: string): Promise<CloudConfigBindResult> {
  await requireDataConsent("cloudSave");
  const verifier = await loadCloudAuthVerifier();
  if (!verifier) throw new Error("缺少 cloud-save verifier。");
  try {
    const response = await fetch(cloudAuthExchangeUrl(), {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        app: CLOUD_SAVE_APP_ID,
        code,
        verifier
      })
    });
    const payload = await safeJsonObject(response);
    if (!response.ok) {
      throw new Error(cloudExchangeFailureMessage(payload));
    }
    const result = parseCloudAuthExchangePayload(payload);
    const auth = await saveCloudAuth({
      app: result.app,
      linuxDoId: result.linuxDoId,
      tokenType: result.tokenType,
      tokenKind: result.tokenKind,
      token: result.token,
      boundAt: nowIso()
    });
    await closeCloudAuthWindow();
    await clearCloudAuthHandshake();
    await reconcileRequestStatsAutoSyncAlarm();
    return {
      binding: toPublicCloudBinding(auth),
      status: auth.lastStatus,
      message: "已绑定 linuxdo-cloud-save。"
    };
  } catch (error) {
    await clearCloudAuthHandshake();
    throw error;
  }
}

function assertCloudSaveCompleteSender(sender: chrome.runtime.MessageSender): void {
  const senderUrl = sender.url ?? sender.tab?.url ?? "";
  if (!isCloudSaveCompleteUrl(senderUrl)) {
    throw new Error("云存档登录完成消息来源不正确。");
  }
}

function isCloudSaveCompleteUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const pattern = new URL(cloudAuthCompleteUrlPattern().replace(/\*$/, ""));
    return url.protocol === pattern.protocol && url.hostname === pattern.hostname && url.pathname === pattern.pathname;
  } catch {
    return false;
  }
}

async function getCloudConfigStatus(): Promise<CloudConfigStatusResult> {
  const auth = await loadCloudAuth();
  if (!auth) {
    return {
      binding: { bound: false },
      status: { state: "unchecked" },
      message: "尚未绑定 linuxdo-cloud-save。"
    };
  }
  await requireDataConsent("cloudSave");
  const status = await fetchCloudConfigStatus(auth);
  return {
    binding: toPublicCloudBinding(auth),
    status,
    message: cloudStatusMessage(status)
  };
}

async function getCloudArchiveLocalState(): Promise<CloudArchiveLocalStateResult> {
  const auth = await loadCloudAuth();
  if (!auth) {
    return {
      binding: { bound: false },
      archiveState: "unbound"
    };
  }
  const currentDigest = await createConfigFingerprint(await loadState());
  const archiveState = auth.lastConfigDigest && auth.lastConfigDigest === currentDigest ? "same" : "different";
  return {
    binding: toPublicCloudBinding(auth),
    archiveState,
    syncedAt: archiveState === "same" ? auth.lastConfigSyncedAt : undefined
  };
}

async function backupCloudConfig(): Promise<CloudConfigBackupResult> {
  await requireDataConsent("cloudSave");
  const auth = await requireCloudAuth();
  const state = await loadState();
  const payload = createConfigExport(state);
  const configDigest = await createConfigFingerprint(state);
  const response = await fetchCloudConfig("PUT", auth, payload);
  if (!response.ok) {
    const status = cloudStatusFromResponse(response);
    await updateCloudAuth((current) => ({ ...current, lastStatus: status }));
    throw new Error(status.message ?? "云端备份失败。");
  }
  const backedUpAt = nowIso();
  const status = summarizeCloudConfigPayload(payload, backedUpAt);
  const updated = await updateCloudAuth((current) => ({
    ...current,
    lastStatus: status,
    lastBackupAt: backedUpAt,
    lastConfigDigest: configDigest,
    lastConfigSyncedAt: backedUpAt,
    lastRequestStatsSyncedAt: backedUpAt,
    lastRequestStatsTotal: state.requestStats.total,
    lastRequestStatsAutoSyncError: undefined
  }));
  return {
    binding: toPublicCloudBinding(updated ?? auth),
    status,
    archiveState: "same",
    message: `已备份 ${status.friendCount ?? 0} 位佬朋友到云端。`
  };
}

async function restoreCloudConfig(): Promise<CloudConfigRestoreResult> {
  await requireDataConsent("cloudSave");
  const auth = await requireCloudAuth();
  const response = await fetchCloudConfig("GET", auth);
  if (!response.ok) {
    const status = cloudStatusFromResponse(response);
    await updateCloudAuth((current) => ({ ...current, lastStatus: status }));
    throw new Error(status.message ?? "读取云端配置失败。");
  }
  const payload = await safeJsonObject(response);
  const file = parseCloudConfigPayload(payload);
  const nextState = await importConfig(JSON.stringify(file));
  const restoredAt = nowIso();
  const status = summarizeCloudConfigPayload(file, restoredAt);
  const configDigest = await createConfigFingerprint(nextState);
  const updated = await updateCloudAuth((current) => ({
    ...current,
    lastStatus: status,
    lastRestoreAt: restoredAt,
    lastConfigDigest: configDigest,
    lastConfigSyncedAt: restoredAt,
    lastRequestStatsSyncedAt: restoredAt,
    lastRequestStatsTotal: nextState.requestStats.total,
    lastRequestStatsAutoSyncError: undefined
  }));
  await reconcileRequestStatsAutoSyncAlarm();
  return {
    binding: toPublicCloudBinding(updated ?? auth),
    status,
    archiveState: "same",
    state: nextState,
    message: nextState.lastSync?.message ?? "已从云端恢复配置。"
  };
}

function registerRequestStatsAutoSyncAlarmListeners(): void {
  try {
    chrome.alarms?.onAlarm?.addListener?.((alarm) => {
      void handleRequestStatsAutoSyncAlarm(alarm).catch(() => {
        // Background alarms are best-effort; failures are recorded in cloud auth when possible.
      });
    });
    chrome.runtime?.onStartup?.addListener?.(() => {
      void reconcileRequestStatsAutoSyncAlarm().catch(() => {
        // Startup reconciliation should never block normal extension startup.
      });
    });
  } catch {
    // Test and older browser surfaces may omit alarms/startup APIs.
  }
}

async function reconcileRequestStatsAutoSyncAlarm(): Promise<void> {
  if (!chrome.alarms) return;
  const [state, auth] = await Promise.all([loadState(), loadCloudAuth()]);
  if (state.settings.requestStatsAutoSyncEnabled && auth && (await hasDataConsent("cloudSave"))) {
    await chrome.alarms.create(REQUEST_STATS_AUTO_SYNC_ALARM_NAME, {
      delayInMinutes: 1,
      periodInMinutes: REQUEST_STATS_AUTO_SYNC_PERIOD_MINUTES
    });
    return;
  }
  await chrome.alarms.clear(REQUEST_STATS_AUTO_SYNC_ALARM_NAME);
}

async function handleRequestStatsAutoSyncAlarm(alarm: chrome.alarms.Alarm): Promise<void> {
  if (alarm.name !== REQUEST_STATS_AUTO_SYNC_ALARM_NAME) return;
  await stateMigrationReady;
  await emojiCatalog.active;
  activeAppCommands += 1;
  try { await runRequestStatsAutoSyncAlarm(); }
  finally { activeAppCommands -= 1; }
}

async function runRequestStatsAutoSyncAlarm(): Promise<void> {
  const state = await loadState();
  if (!state.settings.requestStatsAutoSyncEnabled) {
    await reconcileRequestStatsAutoSyncAlarm();
    return;
  }
  if (!(await hasDataConsent("cloudSave"))) {
    await reconcileRequestStatsAutoSyncAlarm();
    return;
  }
  const auth = await loadCloudAuth();
  if (!auth) {
    await reconcileRequestStatsAutoSyncAlarm();
    return;
  }
  if (!shouldRunRequestStatsAutoSyncToday(auth, new Date())) return;
  await uploadRequestStatsCloudSnapshot(state, auth);
}

function shouldRunRequestStatsAutoSyncToday(auth: CloudAuthState, now: Date): boolean {
  const today = localDateKey(now);
  const latestAttemptAt = latestRequestStatsAutoSyncAttemptAt(auth);
  return !latestAttemptAt || localDateKey(new Date(latestAttemptAt)) !== today;
}

function latestRequestStatsAutoSyncAttemptAt(auth: CloudAuthState): string | undefined {
  const candidates = [auth.lastRequestStatsSyncedAt, auth.lastRequestStatsAutoSyncError?.checkedAt].filter(
    (value): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value))
  );
  return candidates.sort((left, right) => Date.parse(right) - Date.parse(left))[0];
}

async function uploadRequestStatsCloudSnapshot(state: AppState, auth: CloudAuthState): Promise<void> {
  const payload = createConfigExport(state);
  const configDigest = await createConfigFingerprint(state);
  try {
    const response = await fetchCloudConfig("PUT", auth, payload);
    if (!response.ok) {
      const status = cloudStatusFromResponse(response);
      await updateCloudAuth((current) => ({ ...current, lastRequestStatsAutoSyncError: status }));
      return;
    }
    const syncedAt = nowIso();
    const status = summarizeCloudConfigPayload(payload, syncedAt);
    await updateCloudAuth((current) => ({
      ...current,
      lastStatus: status,
      lastConfigDigest: configDigest,
      lastConfigSyncedAt: syncedAt,
      lastRequestStatsSyncedAt: syncedAt,
      lastRequestStatsTotal: state.requestStats.total,
      lastRequestStatsAutoSyncError: undefined
    }));
  } catch (error) {
    const status = cloudConfigStatusFromError("network_error", error instanceof Error ? error.message : "请求统计自动同步失败。");
    await updateCloudAuth((current) => ({ ...current, lastRequestStatsAutoSyncError: status }));
  }
}

async function requireCloudAuth(): Promise<CloudAuthState> {
  const auth = await loadCloudAuth();
  if (!auth) throw new Error("尚未绑定 linuxdo-cloud-save。");
  return auth;
}

async function fetchCloudConfig(method: "GET" | "PUT", auth: CloudAuthState, body?: unknown): Promise<Response> {
  await requireDataConsent("cloudSave");
  try {
    return await fetch(cloudConfigSlotUrl(), {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `${auth.tokenType} ${auth.token}`,
        ...(method === "PUT" ? { "Content-Type": "application/json" } : {})
      },
      ...(method === "PUT" ? { body: JSON.stringify(body ?? {}) } : {})
    });
  } catch (error) {
    throw new Error(sanitizeCloudErrorMessage(error instanceof Error ? error.message : "云存档网络请求失败。"));
  }
}

async function saveCloudAuthVerifier(verifier: string): Promise<void> {
  await chrome.storage?.local?.set?.({ [CLOUD_AUTH_VERIFIER_STORAGE_KEY]: verifier });
}

async function loadCloudAuthVerifier(): Promise<string | null> {
  const result = await chrome.storage?.local?.get?.(CLOUD_AUTH_VERIFIER_STORAGE_KEY);
  const verifier = result?.[CLOUD_AUTH_VERIFIER_STORAGE_KEY];
  return typeof verifier === "string" && verifier.trim() ? verifier : null;
}

async function saveCloudAuthWindowId(windowId: number | undefined): Promise<void> {
  if (typeof windowId !== "number") return;
  await chrome.storage?.local?.set?.({ [CLOUD_AUTH_WINDOW_STORAGE_KEY]: windowId });
}

async function loadCloudAuthWindowId(): Promise<number | null> {
  const result = await chrome.storage?.local?.get?.(CLOUD_AUTH_WINDOW_STORAGE_KEY);
  const windowId = result?.[CLOUD_AUTH_WINDOW_STORAGE_KEY];
  return typeof windowId === "number" && Number.isInteger(windowId) && windowId > 0 ? windowId : null;
}

async function clearCloudAuthHandshake(): Promise<void> {
  await removeLocalStorageKeys([CLOUD_AUTH_VERIFIER_STORAGE_KEY, CLOUD_AUTH_WINDOW_STORAGE_KEY]);
}

async function closeCloudAuthWindow(): Promise<void> {
  const windowId = await loadCloudAuthWindowId();
  if (windowId == null || typeof chrome.windows?.remove !== "function") return;
  try {
    await chrome.windows.remove(windowId);
  } catch {
    // The user may have closed the popup before the completion page reports back.
  }
}

function randomCloudVerifier(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64urlFromBytes(bytes.buffer);
}

function cloudExchangeFailureMessage(payload: Record<string, unknown>): string {
  const error = payload.error;
  if (typeof error === "object" && error != null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "cloud-save exchange failed";
}

async function fetchCloudConfigStatus(auth: CloudAuthState): Promise<CloudConfigStatus> {
  try {
    const response = await fetchCloudConfig("GET", auth);
    if (!response.ok) return cloudStatusFromResponse(response);
    return summarizeCloudConfigPayload(await safeJsonObject(response));
  } catch (error) {
    if (error instanceof Error) {
      if (error.name === "CloudConfigError") return cloudConfigStatusFromError("invalid_config", error.message);
      return cloudConfigStatusFromError("network_error", error.message);
    }
    return cloudConfigStatusFromError("network_error", "云存档状态检查失败。");
  }
}

async function safeJsonObject(response: Response): Promise<Record<string, unknown>> {
  try {
    const payload = (await response.json()) as unknown;
    if (typeof payload === "object" && payload != null && !Array.isArray(payload)) return payload as Record<string, unknown>;
  } catch {
    // Fall through to the curated error below.
  }
  throw cloudConfigStatusError("云端配置不是有效的 JSON 对象。");
}

function cloudConfigStatusError(message: string): Error {
  const error = new Error(message);
  error.name = "CloudConfigError";
  return error;
}

function cloudStatusFromResponse(response: Response): CloudConfigStatus {
  if (response.status === 401 || response.status === 403) {
    return cloudConfigStatusFromError("unauthorized", "云存档授权已失效，请重新绑定。");
  }
  if (response.status === 404) {
    return cloudConfigStatusFromError("missing", "云端还没有配置备份。");
  }
  return cloudConfigStatusFromError("network_error", `云存档请求失败：HTTP ${response.status}`);
}

function cloudStatusMessage(status: CloudConfigStatus): string {
  switch (status.state) {
    case "remote_config":
      return `云端配置：${status.friendCount ?? 0} 位佬朋友。`;
    case "missing":
    case "unauthorized":
    case "invalid_config":
    case "network_error":
      return status.message ?? "云存档状态检查失败。";
    case "unchecked":
      return "尚未检查云端配置。";
  }
}

async function removeLocalStorageKeys(keys: string[]) {
  try {
    await chrome.storage?.local?.remove?.(keys);
  } catch {
    // Storage cleanup is best effort; the canonical app state is saved separately.
  }
}

async function removeSessionStorageKeys(keys: string[]) {
  try {
    await chrome.storage?.session?.remove?.(keys);
  } catch {
    // Session storage may be unavailable in tests or older Chrome surfaces.
  }
}

async function checkForUpdates(force: boolean): Promise<UpdateCheckState> {
  const installed = installedVersion();
  const cached = await loadUpdateCheckState(installed);
  if (!(await hasDataConsent("updateCheck"))) {
    return {
      ...cached,
      status: "permission-required",
      error: DATA_CONSENT_REQUIRED_MESSAGE
    };
  }
  if (!force && cached.checkedAt && isUpdateCheckCacheFresh(cached)) return cached;
  if (activeUpdateCheck) return activeUpdateCheck;

  const request = fetchLatestReleaseUpdateState(installed, stateWriteGeneration).finally(() => {
    if (activeUpdateCheck === request) activeUpdateCheck = null;
  });
  activeUpdateCheck = request;
  return request;
}

async function fetchLatestReleaseUpdateState(installed: string, generation: number): Promise<UpdateCheckState> {
  const next = await fetchLatestReleaseFromApis(installed);
  if (generation === stateWriteGeneration) {
    await saveUpdateCheckState(next);
  }
  return next;
}

async function fetchLatestReleaseFromApis(installed: string): Promise<UpdateCheckState> {
  const primary = await fetchLatestReleaseFromApi(GITHUB_LATEST_RELEASE_API);
  if (primary.ok) return updateCheckStateFromRelease(installed, primary.payload);
  if (primary.status === 404) return updateCheckFailureState(installed, "no-release", "GitHub 仓库还没有 latest release。");
  if (!shouldTryGitHubApiMirror(primary)) {
    return updateCheckFailureState(installed, "error", updateCheckFailureMessage(primary, "GitHub Release 检查失败。"));
  }

  const mirror = await fetchLatestReleaseFromApi(GITHUB_LATEST_RELEASE_API_MIRROR);
  if (mirror.ok) return updateCheckStateFromRelease(installed, mirror.payload);
  if (mirror.status === 404) return updateCheckFailureState(installed, "no-release", "GitHub 仓库还没有 latest release。");
  return updateCheckFailureState(installed, "error", updateCheckFailureMessage(mirror, updateCheckFailureMessage(primary, "GitHub Release 检查失败。")));
}

type LatestReleaseFetchResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; status?: number; error?: string };

async function fetchLatestReleaseFromApi(url: string): Promise<LatestReleaseFetchResult> {
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json"
      }
    });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, payload: (await response.json()) as Record<string, unknown> };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "GitHub Release 检查失败。" };
  }
}

function shouldTryGitHubApiMirror(result: LatestReleaseFetchResult): boolean {
  if (result.ok) return false;
  if (result.error) return true;
  return result.status === 403 || result.status === 429 || (typeof result.status === "number" && result.status >= 500);
}

function updateCheckFailureMessage(result: LatestReleaseFetchResult, fallback: string): string {
  if (result.ok) return fallback;
  if (result.status) return `GitHub Release 检查失败：HTTP ${result.status}`;
  return result.error ?? fallback;
}

function installedVersion(): string {
  return chrome.runtime.getManifest?.().version ?? defaultUpdateCheckState("0.0.0").installedVersion;
}

async function openSidePanel(sender: chrome.runtime.MessageSender): Promise<{ message: string }> {
  return TARGET_BROWSER === "firefox" ? openFirefoxSidebar() : openChromeSidePanel(sender);
}

async function openFirefoxSidebar(): Promise<{ message: string }> {
  const sidebarAction = firefoxSidebarAction();
  if (!sidebarAction?.open) {
    throw new Error("当前 Firefox 无法打开插件侧栏，请从浏览器侧栏菜单打开佬朋友。");
  }
  try {
    await sidebarAction.open();
  } catch {
    throw new Error("当前 Firefox 无法从页面打开插件侧栏，请使用浏览器工具栏按钮或侧栏菜单打开佬朋友。");
  }
  return { message: "已打开插件侧栏。" };
}

async function openChromeSidePanel(sender: chrome.runtime.MessageSender): Promise<{ message: string }> {
  if (!chrome.sidePanel?.open) {
    throw new Error("当前浏览器无法打开插件侧栏，请从浏览器侧栏菜单打开佬朋友。");
  }
  const senderTabId = sender.tab?.id;
  const senderWindowId = sender.tab?.windowId;
  const target = Number.isInteger(senderTabId) && senderTabId! >= 0
    ? { tabId: senderTabId! }
    : Number.isInteger(senderWindowId) && senderWindowId! >= 0 ? { windowId: senderWindowId! } : null;
  if (!target) {
    throw new Error("没有找到发起点击的页面，请使用浏览器工具栏中的佬朋友按钮打开侧栏。");
  }
  try {
    await chrome.sidePanel.open(target);
  } catch (error) {
    if (error instanceof Error && /user gesture|user action/i.test(error.message)) {
      throw new Error("浏览器未收到有效的点击操作，请再次点击打开侧栏，或使用浏览器工具栏中的佬朋友按钮。");
    }
    throw error;
  }
  return { message: "已打开插件侧栏。" };
}

async function openOptionsPage(hash?: string): Promise<{ message: string }> {
  const url = optionsPageUrl(hash);
  const existing = await findExistingOptionsTab();
  if (existing?.id != null) {
    await chrome.tabs.update(existing.id, { url, active: true });
    if (typeof existing.windowId === "number") {
      try {
        await chrome.windows?.update?.(existing.windowId, { focused: true });
      } catch {
        // Focusing another window is best effort; updating the tab is enough.
      }
    }
    return { message: "已打开配置页。" };
  }
  await chrome.tabs.create({ url, active: true });
  return { message: "已打开配置页。" };
}

function optionsPageUrl(hash?: string): string {
  return chrome.runtime.getURL(`src/options/index.html${hash ?? ""}`);
}

async function findExistingOptionsTab(): Promise<chrome.tabs.Tab | null> {
  const optionsPageBase = chrome.runtime.getURL("src/options/index.html");
  const currentWindowTabs = await chrome.tabs.query({ currentWindow: true });
  const currentWindowTab = currentWindowTabs.find((tab) => isOptionsPageTab(tab, optionsPageBase));
  if (currentWindowTab?.id != null) return currentWindowTab;
  const allTabs = await chrome.tabs.query({});
  return allTabs.find((tab) => isOptionsPageTab(tab, optionsPageBase)) ?? null;
}

function isOptionsPageTab(tab: chrome.tabs.Tab, optionsPageBase: string): boolean {
  return typeof tab.url === "string" && (tab.url === optionsPageBase || tab.url.startsWith(`${optionsPageBase}#`));
}

async function addFriendByProfileWithFallback(
  state: AppState,
  username: Username
): Promise<{ state: AppState; result: RefreshResult }> {
  const counter = createRequestStatsCounter();
  const directAdapter = createRefreshAdapter(fetch, counter.record);
  const directRaw = await directAdapter.addFriendByProfile(state, username);
  const direct = { ...directRaw, state: counter.apply(directRaw.state) };
  if (direct.result?.ok) return direct;
  if (!shouldTryExistingTab(direct.result)) return direct;

  const existingTab = await addFriendByProfileFromExistingTab(direct.state, username);
  if (existingTab) return existingTab;
  return {
    state: direct.state,
    result: {
      ok: false,
      source: "existing_tab",
      reason: direct.result.reason,
      message: `${direct.result.message} 请打开一个 linux.do 页面后再添加。`,
      refreshedAt: nowIso()
    }
  };
}

async function lookupFriendProfileWithFallback(username: Username): Promise<BackgroundResponse> {
  const generation = stateWriteGeneration;
  const counter = createRequestStatsCounter();
  const directAdapter = createRefreshAdapter(fetch, counter.record);
  const direct = await directAdapter.lookupFriendProfile(username);
  await persistRequestStats(counter, generation);
  if (direct.ok) return ok(direct.profile);
  if (!shouldTryExistingTab(direct.result)) return { ok: false, error: direct.result.message, reason: direct.result.reason };

  const response = await sendToAvailableLinuxDoTab((tabId) => sendExtractProfileMessage(tabId, username));
  await persistContentRequestStats("profile", response, generation);
  if (!response) {
    return {
      ok: false,
      error: `${direct.result.message} 请打开一个 linux.do 页面后再查找。`,
      reason: direct.result.reason
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      error: response.error,
      reason: response.reason === "unavailable" ? "unavailable" : response.reason
    };
  }
  return ok(response.profile);
}

async function runStandaloneSiteDataTask(
  run: (taskContext: SiteDataTaskContext) => Promise<BackgroundResponse>,
  ownership: SiteDataTaskOwnership = {}
): Promise<BackgroundResponse> {
  const { response } = await dredgeRuns.serialize(async () => {
    if ((await dredgeRuns.reconcile()).activeRunId) throw new Error("已有刷新正在进行，请等待整轮打捞完成。");
    return { response: runSiteDataTask(run, ownership) };
  });
  return response;
}

async function runSiteDataTask(
  run: (taskContext: SiteDataTaskContext) => Promise<BackgroundResponse>,
  ownership: SiteDataTaskOwnership = {}
): Promise<BackgroundResponse> {
  releaseStaleActiveSiteDataTask();
  if (activeSiteDataTask) {
    const current = await loadState();
    return ok({
      ...current,
      lastSync: {
        ok: false,
        source: "manual",
        reason: "unavailable",
        message: "已有刷新正在进行。",
        refreshedAt: nowIso()
      }
    });
  }
  const taskId = `site-data:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const taskRecord: ActiveSiteDataTask = {
    taskId,
    generation: stateWriteGeneration,
    trigger: ownership.trigger,
    timedRunId: ownership.timedRunId,
    controller: new AbortController(),
    promise: Promise.resolve({ ok: false, error: "任务尚未开始。" } satisfies BackgroundResponse)
  };
  activeSiteDataTask = taskRecord;
  const taskContext = taskContextFromRecord(taskRecord);
  const task = run(taskContext);
  taskRecord.promise = task;
  try {
    return await task;
  } finally {
    if (taskMatchesActiveIdentity(taskContext)) {
      if (activeSiteDataTask.progress?.status === "running") {
        if (taskCanWriteProgress(taskContext)) {
          finishSiteDataProgress(taskContext, "error", "刷新任务异常中断。");
        } else {
          finishInvalidatedSiteDataProgress(taskContext);
        }
      }
      activeSiteDataTask = null;
    }
  }
}

function releaseStaleActiveSiteDataTask() {
  if (!activeSiteDataTask || !isStaleRunningSiteDataProgress(activeSiteDataTask.progress)) return;
  finishSiteDataProgress(taskContextFromRecord(activeSiteDataTask), "error", "刷新任务超时，已释放刷新锁。");
  activeSiteDataTask.controller.abort(new ActivityRequestError("timeout"));
  activeSiteDataTask = null;
  invalidateStateWriters();
}

async function refreshFriendProfilesWithFallback(
  state: AppState,
  usernames?: Username[]
): Promise<{ state: AppState; result: RefreshResult }> {
  const taskContext = activeSiteDataTask ? taskContextFromRecord(activeSiteDataTask) : undefined;
  startProfileProgress(state, usernames, "direct_fetch", taskContext);
  const counter = createRequestStatsCounter();
  const directAdapter = createRefreshAdapter(fetch, counter.record);
  const directRaw = await directAdapter.refreshFriendProfiles(state, usernames, (username) => incrementProfileProgress(username, "direct_fetch", taskContext));
  const direct = { ...directRaw, state: counter.apply(directRaw.state) };
  if (direct.result?.ok) {
    finishSiteDataProgress(taskContext, "success");
    return direct;
  }
  if (!shouldTryExistingTab(direct.result)) {
    finishSiteDataProgress(taskContext, "error", direct.result.message);
    return direct;
  }

  finishSiteDataProgress(taskContext, "error", direct.result.message);
  startProfileProgress(direct.state, usernames, "existing_tab", taskContext);
  const existingTab = await refreshFriendProfilesFromExistingTab(direct.state, usernames, taskContext);
  if (existingTab) {
    finishSiteDataProgress(taskContext, existingTab.result.ok ? "success" : "error", existingTab.result.ok ? undefined : existingTab.result.message);
    return existingTab;
  }
  const missingTabResult: { state: AppState; result: RefreshResult } = {
    state: direct.state,
    result: {
      ok: false,
      source: "existing_tab",
      reason: direct.result.reason,
      message: `${direct.result.message} 请打开一个 linux.do 页面后再刷新状态。`,
      refreshedAt: nowIso()
    }
  };
  finishSiteDataProgress(taskContext, "error", missingTabResult.result.message);
  return missingTabResult;
}

async function syncFollowedUsersWithFallback(state: AppState): Promise<{ state: AppState; result: RefreshResult }> {
  const counter = createRequestStatsCounter();
  const directAdapter = createRefreshAdapter(fetch, counter.record);
  const directRaw = await directAdapter.syncFollowedUsers(state);
  const direct = { ...directRaw, state: counter.apply(directRaw.state) };
  if (direct.result?.ok) return direct;
  if (!shouldTryExistingTab(direct.result)) return direct;

  const existingTab = await syncFollowedUsersFromExistingTab(direct.state);
  if (existingTab) return existingTab;
  return {
    state: direct.state,
    result: {
      ok: false,
      source: "existing_tab",
      reason: direct.result.reason,
      message: `${direct.result.message} 请打开一个 linux.do 页面后再同步。`,
      refreshedAt: nowIso()
    }
  };
}

async function addFriendByProfileFromExistingTab(
  state: AppState,
  username: Username
): Promise<{ state: AppState; result: RefreshResult } | null> {
  const response = await sendToAvailableLinuxDoTab((tabId) => sendExtractProfileMessage(tabId, username));
  if (!response) return null;
  if (!response.ok) {
    return {
      state: applyContentRequestStats(state, "profile", response),
      result: {
        ok: false,
        source: "existing_tab",
        reason: response.reason === "unavailable" ? "unavailable" : response.reason,
        message: response.error,
        refreshedAt: nowIso()
      }
    };
  }
  return {
    state: applyContentRequestStats(addFriendFromProfile(state, response.profile), "profile", response),
    result: {
      ok: true,
      source: "existing_tab",
      message: `已通过已打开的 linux.do 页面添加 @${response.profile.username} 为佬朋友。`,
      refreshedAt: nowIso()
    }
  };
}

async function refreshFriendProfilesFromExistingTab(
  state: AppState,
  usernames?: Username[],
  taskContext?: SiteDataTaskContext
): Promise<{ state: AppState; result: RefreshResult } | null> {
  const targets = normalizeRefreshTargets(state, usernames);
  let nextState = state;
  let refreshedCount = 0;
  for (const username of targets) {
    const response = await sendToAvailableLinuxDoTab((tabId) => sendExtractProfileMessage(tabId, username));
    if (!response) return null;
    if (!response.ok) {
      return {
        state: applyContentRequestStats(nextState, "profile", response),
        result: {
          ok: false,
          source: "existing_tab",
          reason: response.reason === "unavailable" ? "unavailable" : response.reason,
          message: response.error,
          refreshedAt: nowIso()
        }
      };
    }
    nextState = applyContentRequestStats(upsertFriendProfile(nextState, response.profile), "profile", response);
    refreshedCount += 1;
    incrementProfileProgress(username, "existing_tab", taskContext);
  }
  return {
    state: nextState,
    result: {
      ok: true,
      source: "existing_tab",
      message: `已通过已打开的 linux.do 页面刷新 ${refreshedCount} 位佬朋友状态。`,
      refreshedAt: nowIso()
    }
  };
}

async function refreshFriendActivityWithFallback(
  state: AppState,
  scopeInput?: ActivityRefreshScope,
  taskContext?: SiteDataTaskContext
): Promise<{ state: AppState; result: RefreshResult }> {
  const scope = normalizeActivityRefreshScope(scopeInput);
  startActivityProgress(state, scope, "direct_fetch", taskContext);
  const counter = createRequestStatsCounter();
  const directAdapter = createRefreshAdapter(fetch, counter.record);
  assertActivityTaskCurrent(taskContext);
  const directRaw = await directAdapter.refreshFriendActivity(state, scope, (step) => incrementActivityProgress(step, "direct_fetch", taskContext), {
    signal: taskContext?.controller.signal,
    onRequestStart: (step) => startActivityRequestProgress(step, "direct_fetch", taskContext)
  });
  assertActivityTaskCurrent(taskContext);
  const direct = { ...directRaw, state: counter.apply(directRaw.state) };
  if (!direct.result.ok && direct.result.reason === "timeout") {
    direct.result = { ...direct.result, message: `${activeSiteDataTask?.progress?.currentLabel ?? "动态"}（后台请求）：${direct.result.message}` };
  }
  if (direct.result?.ok) {
    finishActivityProgress(taskContext, "success");
    return direct;
  }
  const directFailure = direct.result as Exclude<RefreshResult, { ok: true }>;
  if (!shouldTryExistingTab(directFailure)) {
    finishActivityProgress(taskContext, "error", directFailure.message);
    return direct;
  }

  startActivityProgress(direct.state, scope, "existing_tab", taskContext);
  assertActivityTaskCurrent(taskContext);
  const existingTab = await refreshFriendActivityFromExistingTab(direct.state, scope, taskContext);
  assertActivityTaskCurrent(taskContext);
  if (existingTab) {
    finishActivityProgress(taskContext, existingTab.result.ok ? "success" : "error", existingTab.result.ok ? undefined : existingTab.result.message);
    return existingTab;
  }
  const missingTabResult: { state: AppState; result: RefreshResult } = {
    state: direct.state,
    result: {
      ok: false,
      source: "existing_tab",
      reason: directFailure.reason,
      message: `${directFailure.message} 请打开一个 linux.do 页面后再刷新动态。`,
      refreshedAt: nowIso()
    }
  };
  finishActivityProgress(taskContext, "error", missingTabResult.result.message);
  return missingTabResult;
}

function shouldTryExistingTab(result: RefreshResult): boolean {
  return !result.ok && ["challenge", "blocked", "rate_limited", "unavailable", "network_error"].includes(result.reason);
}

function startActivityProgress(state: AppState, scope: ActivityRefreshScope, source: RefreshResult["source"], taskContext?: SiteDataTaskContext) {
  if (!taskContext || !taskCanWriteProgress(taskContext)) return;
  const targets = planActivityRefreshTargets(state, scope);
  const now = nowIso();
  const progress: ActivityRefreshTaskProgress = {
    taskId: taskContext.taskId,
    taskType: "activity",
    status: "running",
    trigger: taskContext.trigger,
    timedRunId: taskContext.timedRunId,
    scope,
    completed: 0,
    total: targets.reduce((sum, target) => sum + target.steps.length, 0),
    source,
    startedAt: now,
    updatedAt: now
  };
  setActivityProgress(taskContext, progress);
}

function startProfileProgress(state: AppState, usernames: Username[] | undefined, source: RefreshResult["source"], taskContext?: SiteDataTaskContext) {
  if (!taskContext || !taskCanWriteProgress(taskContext)) return;
  const targets = normalizeRefreshTargets(state, usernames);
  const now = nowIso();
  const progress: ProfileRefreshTaskProgress = {
    taskId: taskContext.taskId,
    taskType: "profiles",
    status: "running",
    trigger: taskContext.trigger,
    timedRunId: taskContext.timedRunId,
    usernames: targets,
    completed: 0,
    total: targets.length,
    source,
    startedAt: now,
    updatedAt: now
  };
  setSiteDataProgress(taskContext, progress);
}

function assertActivityTaskCurrent(taskContext?: SiteDataTaskContext) {
  if (taskContext && (taskContext.controller.signal.aborted || !taskCanWriteProgress(taskContext))) throw new ActivityRequestError("cancelled");
}

function startActivityRequestProgress(step: ActivityRequestStep, source: RefreshResult["source"], taskContext?: SiteDataTaskContext) {
  assertActivityTaskCurrent(taskContext);
  const progress = activeSiteDataTask?.progress;
  if (!taskContext || progress?.taskType !== "activity") return;
  setActivityProgress(taskContext, { ...progress, currentLabel: step.label, source, phase: "request", requestStartedAt: nowIso(), updatedAt: nowIso() });
}

function incrementActivityProgress(step: ActivityRequestStep, source: RefreshResult["source"], taskContext?: SiteDataTaskContext) {
  if (!taskContext || !taskCanWriteProgress(taskContext) || !activeSiteDataTask?.progress || activeSiteDataTask.progress.taskType !== "activity") return;
  setActivityProgress(taskContext, {
    ...activeSiteDataTask.progress,
    status: "running",
    completed: Math.min(activeSiteDataTask.progress.completed + 1, activeSiteDataTask.progress.total),
    currentLabel: step.label,
    requestStartedAt: undefined,
    source,
    updatedAt: nowIso()
  });
}

function incrementProfileProgress(username: Username, source: RefreshResult["source"], taskContext?: SiteDataTaskContext) {
  if (!taskContext || !taskCanWriteProgress(taskContext) || !activeSiteDataTask?.progress || activeSiteDataTask.progress.taskType !== "profiles") return;
  setSiteDataProgress(taskContext, {
    ...activeSiteDataTask.progress,
    status: "running",
    completed: Math.min(activeSiteDataTask.progress.completed + 1, activeSiteDataTask.progress.total),
    currentLabel: `@${username}`,
    source,
    updatedAt: nowIso()
  });
}

function finishActivityProgress(taskContext: SiteDataTaskContext | undefined, status: "success" | "error" | "cancelled", error?: string) {
  finishSiteDataProgress(taskContext, status, error);
}

function finishSiteDataProgress(taskContext: SiteDataTaskContext | undefined, status: "success" | "error" | "cancelled", error?: string) {
  if (!taskContext || !taskCanWriteProgress(taskContext) || !activeSiteDataTask?.progress) return;
  const now = nowIso();
  setSiteDataProgress(taskContext, {
    ...activeSiteDataTask.progress,
    status,
    updatedAt: now,
    finishedAt: now,
    requestStartedAt: undefined,
    error
  });
}

function setActivityProgress(taskContext: SiteDataTaskContext, progress: ActivityRefreshTaskProgress) {
  setSiteDataProgress(taskContext, progress);
}

function setSiteDataProgress(taskContext: SiteDataTaskContext, progress: SiteDataTaskProgress) {
  if (!taskCanWriteProgress(taskContext)) return;
  const task = activeSiteDataTask;
  if (!task) return;
  task.progress = progress;
  lastSiteDataProgress = progress;
  void saveSiteDataProgressState(progress);
  broadcastSiteDataProgress(progress);
}

function retireDredgeRunTask(runId: string) {
  notificationControllers.get(runId)?.abort(new ActivityRequestError("cancelled"));
  notificationControllers.delete(runId);
  const task = activeSiteDataTask;
  if (!task || task.timedRunId !== runId) return;
  retireActivityTask(task, "user_cancelled", "本次打捞已停止。");
}

function retireActivityTask(task: ActiveSiteDataTask, reason: "user_cancelled" | "timed_disabled", message: string) {
  task.controller.abort(new ActivityRequestError("cancelled"));
  if (task.progress?.taskType === "activity") {
    const now = nowIso();
    const progress: ActivityRefreshTaskProgress = { ...task.progress, status: "cancelled", retiredReason: reason,
      requestStartedAt: undefined, updatedAt: now, finishedAt: now, error: message };
    lastSiteDataProgress = progress;
    void saveSiteDataProgressState(progress);
    broadcastSiteDataProgress(progress);
  }
  if (activeSiteDataTask === task) activeSiteDataTask = null;
  invalidateStateWriters();
}

async function stopActivityRefresh(command: { runId?: string; taskId?: string }, retiredReason: "user_cancelled" | "timed_disabled" = "user_cancelled") {
  const session = await loadTimedActivityRefreshSessionState();
  const task = activeSiteDataTask;
  const progress = task?.progress ?? lastSiteDataProgress ?? await loadSiteDataProgressState();
  const currentRunId = session.activeRunId ?? task?.timedRunId;
  // A stale page can only retire the task it displayed, never a newer round.
  const mismatch = command.runId
    ? (currentRunId && currentRunId !== command.runId) || (task && task.timedRunId !== command.runId)
    : (task && task.taskId !== command.taskId) || (currentRunId && (progress?.taskId !== command.taskId || progress?.timedRunId !== currentRunId));
  if (mismatch || task?.progress?.taskType === "profiles") return {
    state: await loadState(), session, progress: currentSiteDataProgress(), stopped: false, message: "该任务已结束，新的任务未受影响。"
  };
  const message = "已停止打捞，自动捞料已关闭";
  if (task) retireActivityTask(task, retiredReason, message);
  if (currentRunId) {
    notificationControllers.get(currentRunId)?.abort(new ActivityRequestError("cancelled"));
    await dredgeRuns.finish(currentRunId, "cancel");
  }
  // A service-worker restart can leave only a persisted progress record.
  if (!task && progress?.taskType === "activity" && (progress.taskId === command.taskId || progress.timedRunId === command.runId)) {
    const stoppedProgress: ActivityRefreshTaskProgress = { ...progress, status: "cancelled", retiredReason,
      requestStartedAt: undefined, updatedAt: nowIso(), finishedAt: nowIso(), error: message };
    lastSiteDataProgress = stoppedProgress;
    await saveSiteDataProgressState(stoppedProgress);
    broadcastSiteDataProgress(stoppedProgress);
  }
  const state = await updateAppState((current) => ({ ...current, settings: { ...current.settings, timedActivityRefreshEnabled: false } }));
  const stoppedSession = await patchTimedActivityRefreshSessionState({
    activeRunId: undefined, controllerSurfaceId: undefined, controllerClaimedAt: undefined,
    controllerHeartbeatAt: undefined, pendingDue: false, nextDueAt: undefined,
    pausedReason: undefined, pausedMessage: undefined
  });
  return { state, session: stoppedSession, progress: currentSiteDataProgress(), stopped: true, message };
}

function finishInvalidatedSiteDataProgress(taskContext: SiteDataTaskContext) {
  if (!taskMatchesActiveIdentity(taskContext) || lastSiteDataProgress?.taskId !== taskContext.taskId) return;
  const task = activeSiteDataTask;
  if (!task?.progress) return;
  const now = nowIso();
  const progress: SiteDataTaskProgress = {
    ...task.progress,
    status: "error",
    updatedAt: now,
    finishedAt: now,
    error: "刷新结果已被较新的本地状态变更丢弃。"
  };
  lastSiteDataProgress = progress;
  void saveSiteDataProgressState(progress);
  broadcastSiteDataProgress(progress);
}

function taskContextFromRecord(task: ActiveSiteDataTask): SiteDataTaskContext {
  return {
    taskId: task.taskId,
    generation: task.generation,
    trigger: task.trigger,
    timedRunId: task.timedRunId,
    controller: task.controller
  };
}

function taskMatchesActiveIdentity(taskContext: SiteDataTaskContext | undefined): taskContext is SiteDataTaskContext {
  return (
    !!taskContext &&
    !!activeSiteDataTask &&
    activeSiteDataTask.taskId === taskContext.taskId &&
    activeSiteDataTask.generation === taskContext.generation
  );
}

function taskCanWriteProgress(taskContext: SiteDataTaskContext | undefined): taskContext is SiteDataTaskContext {
  const task = activeSiteDataTask;
  return !!taskContext && !!task && task.taskId === taskContext.taskId && task.generation === taskContext.generation && task.generation === stateWriteGeneration;
}

function siteDataTaskOwnershipFromCommand(command: Extract<BackgroundCommand, { type: "refreshFriendActivity" }>): SiteDataTaskOwnership {
  if (!command.trigger) return {};
  return { trigger: command.trigger, timedRunId: command.timedRunId };
}

function currentSiteDataProgress(): SiteDataTaskProgress | null {
  const progress = activeSiteDataTask?.generation === stateWriteGeneration ? (activeSiteDataTask.progress ?? lastSiteDataProgress) : lastSiteDataProgress;
  if (isStaleRunningSiteDataProgress(progress)) return null;
  return progress ?? null;
}

function clearActiveSiteDataTask() {
  activeSiteDataTask?.controller.abort(new ActivityRequestError("cancelled"));
  for (const controller of notificationControllers.values()) controller.abort(new ActivityRequestError("cancelled"));
  notificationControllers.clear();
  activeSiteDataTask = null;
}

function broadcastSiteDataProgress(progress: SiteDataTaskProgress) {
  try {
    void Promise.resolve(chrome.runtime.sendMessage({ type: "linuxdoFriends.siteDataProgress", progress })).catch(() => undefined);
  } catch {
    // Popup or side-panel may be closed while the task continues.
  }
}

async function syncFollowedUsersFromExistingTab(state: AppState): Promise<{ state: AppState; result: RefreshResult } | null> {
  const response = await sendToAvailableLinuxDoTab(sendExtractFollowingMessage);
  if (!response) return null;
  if (!response.ok) {
    return {
      state: applyContentRequestStats(state, "following", response),
      result: {
        ok: false,
        source: "existing_tab",
        reason: response.reason === "unavailable" ? "unavailable" : response.reason,
        message: response.error,
        refreshedAt: nowIso()
      }
    };
  }

  let nextState: AppState = applyContentRequestStats(
    {
      ...state,
      currentAccount: { username: response.username, verifiedAt: nowIso(), source: "latest_header" }
    },
    "following",
    response
  );
  for (const user of response.users) {
    nextState = upsertFollowedUser(nextState, { ...user, source: "sync" });
  }
  return {
    state: nextState,
    result: {
      ok: true,
      source: "existing_tab",
      message: `已通过已打开的 linux.do 页面识别 @${response.username}，同步 ${response.users.length} 位关注用户。`,
      refreshedAt: nowIso()
    }
  };
}

async function refreshFriendActivityFromExistingTab(
  state: AppState,
  scopeInput?: ActivityRefreshScope,
  taskContext?: SiteDataTaskContext
): Promise<{ state: AppState; result: RefreshResult } | null> {
  const scope = normalizeActivityRefreshScope(scopeInput);
  const targets = planActivityRefreshTargets(state, scope);
  const collectedTargets: Array<{ username: Username; items: ActivityItem[]; refreshedKinds: ActivityRefreshKind[] }> = [];
  const feedWaterlineAt = latestActivityRefreshAt(state);
  let statsState = state;
  let refreshedCount = 0;
  for (const target of targets) {
    const items: ActivityItem[] = [];
    for (const step of target.steps) {
      assertActivityTaskCurrent(taskContext);
      startActivityRequestProgress(step, "existing_tab", taskContext);
      const response = await sendToAvailableLinuxDoTab((tabId) => {
        assertActivityTaskCurrent(taskContext);
        return sendExtractActivityMessage(tabId, target.username, step, taskContext?.controller.signal);
      });
      assertActivityTaskCurrent(taskContext);
      if (!response) return null;
      if (!response.ok) {
        return {
          state: applyContentRequestStats(statsState, "activity", response),
          result: {
            ok: false,
            source: "existing_tab",
            reason: response.reason === "unavailable" ? "unavailable" : response.reason,
            message: response.reason === "timeout" ? `${step.label}（页面请求）：${response.error}` : response.error,
            refreshedAt: nowIso()
          }
        };
      }
      statsState = applyContentRequestStats(statsState, "activity", response);
      items.push(...response.activity.items);
      incrementActivityProgress(step, "existing_tab", taskContext);
    }
    collectedTargets.push({ username: target.username, items: sortActivityItems(items), refreshedKinds: target.refreshedKinds });
    refreshedCount += 1;
  }
  let nextState = collectedTargets.length ? clearActivityNewFlags(statsState) : statsState;
  for (const target of collectedTargets) {
    nextState = applyScopedActivityRefresh(
      nextState,
      target.username,
      target.items,
      target.refreshedKinds,
      "existing_tab",
      undefined,
      { clearExistingNew: false, feedWaterlineAt }
    );
  }
  const refreshedAt = nowIso();
  const collected = collectLaoFindsItems(nextState, collectedTargets.flatMap((target) => target.items), refreshedAt);
  return {
    state: collected.state,
    result: {
      ok: true,
      source: "existing_tab",
      message: `已通过已打开的 linux.do 页面刷新 ${refreshedCount} 位好友动态。`,
      refreshedAt
    }
  };
}

async function findUsableLinuxDoTabId(): Promise<number | null> {
  const ids = await linuxDoTabCandidateIds();
  return ids[0] ?? null;
}

async function linuxDoTabCandidateIds(): Promise<number[]> {
  const seen = new Set<number>();
  const ids: number[] = [];
  function add(id: unknown) {
    if (typeof id !== "number" || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  }
  freshReadyHeartbeats().forEach((heartbeat) => add(heartbeat.tabId));
  try {
    const tabs = await chrome.tabs.query({ url: "https://linux.do/*" });
    tabs.forEach((tab) => add(tab.id));
  } catch {
    // Heartbeat candidates are still useful if tab query is unavailable.
  }
  return ids;
}

async function commitAvatarCacheResponse(
  sourceUrl: string,
  response: ContentScriptAvatarResponse,
  isCurrent: () => boolean
): Promise<void> {
  await dredgeRuns.serialize(async () => {
    const latest = await loadState();
    if (!isCurrent() || resettingAvatars) return;
    const state = applyContentRequestStats(latest, "avatar", response);
    if (!response.ok) {
      if (state !== latest) await saveState(state);
      return;
    }
    const normalizedSource = normalizeAvatarUrl(sourceUrl);
    if (!normalizedSource || normalizeAvatarUrl(response.sourceUrl) !== normalizedSource) return;
    const now = nowIso();
    let changed = false;
    const avatarCache = { ...state.avatarCache };
    for (const target of avatarTargets(state).filter((target) => target.avatarUrl === normalizedSource)) {
      if (normalizeAvatarUrl(state.avatarCache[target.username]?.sourceUrl) !== normalizedSource ||
          state.avatarCache[target.username]?.dataUrl !== response.dataUrl ||
          state.avatarCache[target.username]?.contentType !== response.contentType ||
          state.avatarCache[target.username]?.byteLength !== response.byteLength) {
        avatarCache[target.username] = {
          username: target.username,
          sourceUrl: response.sourceUrl,
          dataUrl: response.dataUrl,
          contentType: response.contentType,
          byteLength: response.byteLength,
          updatedAt: now
        };
        changed = true;
      }
    }
    if (!isCurrent() || resettingAvatars) return;
    if (changed || state !== latest) await saveState(changed ? { ...state, avatarCache } : state);
  });
}

type LinuxDoContentResponse =
  | ContentScriptCurrentAccountResponse
  | ContentScriptFollowingResponse
  | ContentScriptProfileResponse
  | ContentScriptActivityResponse
  | ContentScriptAvatarResponse
  | ContentScriptEmojiResponse;

async function sendToAvailableLinuxDoTab<T extends LinuxDoContentResponse>(send: (tabId: number) => Promise<T>): Promise<T | null> {
  const ids = await linuxDoTabCandidateIds();
  let lastUnavailable: T | null = null;
  for (const tabId of ids) {
    const response = await send(tabId);
    if (response.ok) return response;
    if (response.reason !== "unavailable") return response;
    pageScriptHeartbeats.delete(tabId);
    lastUnavailable = response;
  }
  return lastUnavailable;
}

function isContentScriptHeartbeatMessage(value: unknown): value is ContentScriptHeartbeatMessage {
  if (typeof value !== "object" || value == null) return false;
  const message = value as Partial<ContentScriptHeartbeatMessage>;
  return (
    message.type === "linuxdoFriends.pageHeartbeat" &&
    typeof message.url === "string" &&
    (message.title === undefined || typeof message.title === "string") &&
    (message.status === "ready" || message.status === "challenge" || message.status === "unavailable") &&
    typeof message.hasLauncher === "boolean"
  );
}

function handlePageHeartbeat(message: ContentScriptHeartbeatMessage, sender: chrome.runtime.MessageSender, fromProbe = false): PageScriptStatusSnapshot {
  const tabId = sender.tab?.id;
  if (typeof tabId !== "number") {
    return pageScriptStatusSnapshot();
  }
  const heartbeat: PageScriptHeartbeat = {
    tabId,
    windowId: sender.tab?.windowId,
    url: message.url,
    title: message.title,
    status: message.status,
    hasLauncher: message.hasLauncher,
    updatedAt: nowIso()
  };
  const previousStatus = pageScriptHeartbeats.get(tabId)?.status;
  pageScriptHeartbeats.set(tabId, heartbeat);
  if (fromProbe) {
    if (heartbeat.status === "ready" && previousStatus !== "ready") pendingPageRecovery.add(tabId);
    if (heartbeat.status !== "ready") pendingPageRecovery.delete(tabId);
  } else {
    const recoveryPending = pendingPageRecovery.delete(tabId);
    if (heartbeat.status === "ready" && (previousStatus !== "ready" || recoveryPending)) {
      void stateMigrationReady.then(() => emojiCatalog.refresh({ pageReady: true })).catch(() => undefined);
      if (!resettingEmojiImages) void stateMigrationReady.then(() => emojiImages.start({ pageReady: true })).catch(() => undefined);
      if (!resettingAvatars) void stateMigrationReady.then(() => avatarCacheService.enqueue(undefined, { pageReady: true })).catch(() => undefined);
    }
  }
  if (sender.tab?.active === true && heartbeat.status === "ready") {
    activePageScriptTabId = tabId;
  }
  prunePageHeartbeats();
  broadcastPageScriptStatus();
  return pageScriptStatusSnapshot();
}

function pageScriptStatusSnapshot(): PageScriptStatusSnapshot {
  prunePageHeartbeats();
  const now = nowIso();
  const entries = [...pageScriptHeartbeats.values()].sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  const fresh = entries.filter((entry) => Date.now() - Date.parse(entry.updatedAt) <= PAGE_SCRIPT_HEARTBEAT_FRESH_MS);
  const ready = fresh.filter((entry) => entry.status === "ready");
  const challenge = fresh.filter((entry) => entry.status === "challenge");
  const staleCount = entries.length - fresh.length;
  const activeReadyTabId = activePageScriptTabId != null && ready.some((entry) => entry.tabId === activePageScriptTabId) ? activePageScriptTabId : undefined;
  return {
    status: ready.length > 0 ? "connected" : challenge.length > 0 ? "challenge" : entries.length > 0 ? "stale" : "missing",
    connectedCount: ready.length,
    staleCount,
    heartbeats: entries,
    selectedTabId: activeReadyTabId,
    updatedAt: now
  };
}

function freshReadyHeartbeats(): PageScriptHeartbeat[] {
  prunePageHeartbeats();
  const nowMs = Date.now();
  return [...pageScriptHeartbeats.values()]
    .filter((entry) => isFreshReadyPageScriptHeartbeat(entry, nowMs))
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
}

function prunePageHeartbeats() {
  const nowMs = Date.now();
  for (const [tabId, heartbeat] of pageScriptHeartbeats) {
    if (nowMs - Date.parse(heartbeat.updatedAt) > PAGE_SCRIPT_HEARTBEAT_STALE_MS) {
      pageScriptHeartbeats.delete(tabId);
      pendingPageRecovery.delete(tabId);
      if (activePageScriptTabId === tabId) {
        activePageScriptTabId = undefined;
      }
    }
  }
}

function registerActiveTabListeners() {
  try {
    chrome.tabs?.onActivated?.addListener?.((activeInfo) => {
      activePageScriptTabId = activeInfo.tabId;
      broadcastPageScriptStatus();
    });
    chrome.tabs?.onUpdated?.addListener?.((tabId, change) => {
      if (!change.url && change.status !== "loading") return;
      if (!pageScriptRepairs.has(tabId) && !pageScriptHeartbeats.has(tabId)) return;
      if (pageScriptRepairs.has(tabId)) pageNavigationRevisions.set(tabId, (pageNavigationRevisions.get(tabId) ?? 0) + 1);
      pageScriptHeartbeats.delete(tabId);
      pendingPageRecovery.delete(tabId);
      broadcastPageScriptStatus();
    });
    chrome.tabs?.onRemoved?.addListener?.((tabId) => {
      if (pageScriptRepairs.has(tabId)) pageNavigationRevisions.set(tabId, (pageNavigationRevisions.get(tabId) ?? 0) + 1);
      pageScriptHeartbeats.delete(tabId);
      pendingPageRecovery.delete(tabId);
      if (activePageScriptTabId === tabId) {
        activePageScriptTabId = undefined;
      }
      broadcastPageScriptStatus();
    });
  } catch {
    // Tests and partial browser surfaces may not expose tab lifecycle events.
  }
}

async function refreshActivePageScriptTabFromChrome() {
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (typeof activeTab?.id !== "number") return;
    activePageScriptTabId = isLinuxDoTab(activeTab) ? activeTab.id : undefined;
  } catch {
    // A stale cached activation is better than failing the status request in partial browser surfaces.
  }
}

function broadcastPageScriptStatus() {
  const status = pageScriptStatusSnapshot();
  void savePageScriptStatusState(status);
  try {
    void Promise.resolve(chrome.runtime.sendMessage({ type: "linuxdoFriends.pageScriptStatus", status })).catch(() => undefined);
  } catch {
    // Side panel may be closed. The next getPageScriptStatus call will read the in-memory snapshot.
  }
}

async function repairLinuxDoPageScript(tabId?: number): Promise<PageRepairResult> {
  const targetTab = await findRepairTargetTab(tabId);
  if (targetTab?.id == null) return openLinuxDoHome();
  const targetTabId = targetTab.id;
  const existing = pageScriptRepairs.get(targetTabId);
  if (existing) return existing;
  const repair = repairExistingPageScript(targetTab);
  pageScriptRepairs.set(targetTabId, repair);
  try { return await repair; }
  finally {
    if (pageScriptRepairs.get(targetTabId) === repair) {
      pageScriptRepairs.delete(targetTabId);
      pageNavigationRevisions.delete(targetTabId);
    }
  }
}

async function repairExistingPageScript(targetTab: chrome.tabs.Tab): Promise<PageRepairResult> {
  const tabId = targetTab.id!;
  const revision = pageNavigationRevisions.get(tabId) ?? 0;
  const generation = stateWriteGeneration;
  const previousHeartbeat = pageScriptHeartbeats.get(tabId);
  await activateTab(targetTab);
  activePageScriptTabId = tabId;
  const probed = await probePageScript(tabId);
  let currentTab: chrome.tabs.Tab | undefined;
  try { currentTab = await chrome.tabs.get(tabId); } catch { /* The tab may close during the probe. */ }
  if (!currentTab || !isLinuxDoTab(currentTab) || currentTab.url !== targetTab.url ||
      (pageNavigationRevisions.get(tabId) ?? 0) !== revision || stateWriteGeneration !== generation) {
    throw new Error("页面已关闭或发生变化，请在当前 linux.do 页面重新连接。");
  }
  // A regular heartbeat received during the probe is newer than its response.
  const latest = pageScriptHeartbeats.get(tabId);
  const page = latest && latest !== previousHeartbeat && latest.url === currentTab.url ? latest : probed;
  if (page && page.url !== currentTab.url) {
    throw new Error("页面已发生变化，请在当前 linux.do 页面重新连接。");
  }
  if (page && (page.status === "ready" || page.status === "challenge")) {
    handlePageHeartbeat({ ...page, type: "linuxdoFriends.pageHeartbeat" }, { tab: currentTab }, true);
    return {
      message: page.status === "ready" ? "页面已连接。" : "页面需要浏览器验证，请在当前页面完成后重试。",
      tabId,
      openedNewTab: false
    };
  }
  pageScriptHeartbeats.delete(tabId);
  pendingPageRecovery.delete(tabId);
  broadcastPageScriptStatus();
  try { await chrome.tabs.reload(tabId); }
  catch { throw new Error("已切换到 linux.do 页面，但刷新失败，请手动刷新页面后重试。"); }
  return { message: "已刷新 linux.do 页面。", tabId, openedNewTab: false };
}

async function probePageScript(tabId: number): Promise<Omit<ContentScriptHeartbeatMessage, "type"> | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response: unknown = await Promise.race([
      chrome.tabs.sendMessage(tabId, { type: "linuxdoFriends.getPageStatus" }, { frameId: 0 }),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PAGE_SCRIPT_PROBE_TIMEOUT_MS); })
    ]);
    if (!response || typeof response !== "object" || !("ok" in response) || response.ok !== true || !("page" in response)) return null;
    const page = response.page;
    if (!page || typeof page !== "object") return null;
    const message = { ...page, type: "linuxdoFriends.pageHeartbeat" };
    return isContentScriptHeartbeatMessage(message) && isLinuxDoTab({ url: message.url } as chrome.tabs.Tab) ? message : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function activateLinuxDoPageTab(tabId: number): Promise<PageRepairResult> {
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    pageScriptHeartbeats.delete(tabId);
    throw new Error("这个 linux.do 页面已不可用，请重新打开。");
  }
  if (tab.id == null || !isLinuxDoTab(tab)) {
    pageScriptHeartbeats.delete(tabId);
    throw new Error("只能切换到当前可用的 linux.do 页面。");
  }
  await activateTab(tab);
  activePageScriptTabId = tab.id;
  broadcastPageScriptStatus();
  return { message: "已切换到 linux.do 页面。", tabId: tab.id, openedNewTab: false };
}

async function openLinuxDoHome(): Promise<PageRepairResult> {
  const existing = await findRepairTargetTab();
  if (existing?.id != null) {
    await activateTab(existing);
    activePageScriptTabId = existing.id;
    return { message: "已切换到 linux.do 页面。", tabId: existing.id, openedNewTab: false };
  }
  const tab = await chrome.tabs.create({ url: "https://linux.do/", active: true });
  return { message: "已打开 linux.do 首页。", tabId: tab.id, openedNewTab: true };
}

async function openActivityLink(inputUrl: string): Promise<PageRepairResult> {
  const url = normalizeLinuxDoUrl(inputUrl);
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (typeof activeTab?.id === "number" && isLinuxDoTab(activeTab)) {
    const navigation = await sendNavigateInPageMessage(activeTab.id, url);
    if (navigation.ok) {
      return { message: "已在当前 linux.do 页面打开动态。", tabId: activeTab.id, openedNewTab: false };
    }
    await chrome.tabs.update(activeTab.id, { url });
    return { message: "页面脚本不可用，已在当前 linux.do 标签页打开动态。", tabId: activeTab.id, openedNewTab: false };
  }
  const tab = await chrome.tabs.create({ url, active: true });
  return { message: "已打开动态。", tabId: tab.id, openedNewTab: true };
}

function normalizeLinuxDoUrl(value: string): string {
  const url = new URL(value, "https://linux.do");
  if (url.protocol !== "https:" || url.hostname !== "linux.do") {
    throw new Error("只能打开 linux.do 站内动态。");
  }
  return url.href;
}

function isLinuxDoTab(tab: chrome.tabs.Tab): boolean {
  return typeof tab.url === "string" && tab.url.startsWith("https://linux.do/");
}

async function findRepairTargetTab(tabId?: number): Promise<chrome.tabs.Tab | null> {
  try {
    if (typeof tabId === "number") {
      const tab = await chrome.tabs.get(tabId);
      if (tab?.url?.startsWith("https://linux.do/")) return tab;
    }
  } catch {
    pageScriptHeartbeats.delete(tabId ?? -1);
  }
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (activeTab?.id != null && isLinuxDoTab(activeTab)) return activeTab;
  } catch {
    // Fall back to known linux.do pages when active-tab lookup is unavailable.
  }
  const heartbeatTabId = pageScriptStatusSnapshot().selectedTabId ?? pageScriptStatusSnapshot().heartbeats[0]?.tabId;
  if (typeof heartbeatTabId === "number") {
    try {
      const tab = await chrome.tabs.get(heartbeatTabId);
      if (tab?.url?.startsWith("https://linux.do/")) return tab;
    } catch {
      pageScriptHeartbeats.delete(heartbeatTabId);
    }
  }
  try {
    const tabs = await chrome.tabs.query({ url: "https://linux.do/*" });
    return tabs.find((candidate) => typeof candidate.id === "number") ?? null;
  } catch {
    return null;
  }
}

async function activateTab(tab: chrome.tabs.Tab) {
  if (tab.id == null) return;
  await chrome.tabs.update(tab.id, { active: true });
  if (typeof tab.windowId === "number") {
    try {
      await chrome.windows?.update?.(tab.windowId, { focused: true });
    } catch {
      // Focusing the window is best effort; activating the tab is the core repair.
    }
  }
}

async function sendExtractFollowingMessage(tabId: number): Promise<ContentScriptFollowingResponse> {
  try {
    const response = (await chrome.tabs.sendMessage(tabId, { type: "linuxdoFriends.extractFollowing" })) as
      | ContentScriptFollowingResponse
      | undefined;
    return response ?? { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面没有响应同步请求，请刷新页面后重试。" };
  } catch {
    return { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面未加载佬朋友脚本，请刷新 linux.do 页面后重试。" };
  }
}

async function sendExtractCurrentAccountMessage(tabId: number): Promise<ContentScriptCurrentAccountResponse> {
  try {
    const response = (await chrome.tabs.sendMessage(tabId, { type: "linuxdoFriends.extractCurrentAccount" })) as
      | ContentScriptCurrentAccountResponse
      | undefined;
    return response ?? { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面没有响应账号识别请求，请刷新页面后重试。" };
  } catch {
    return { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面未加载佬朋友脚本，请刷新 linux.do 页面后重试。" };
  }
}

async function sendExtractProfileMessage(tabId: number, username: Username): Promise<ContentScriptProfileResponse> {
  try {
    const response = (await chrome.tabs.sendMessage(tabId, {
      type: "linuxdoFriends.extractProfile",
      username
    })) as ContentScriptProfileResponse | undefined;
    return response ?? { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面没有响应状态刷新请求，请刷新页面后重试。" };
  } catch {
    return { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面未加载佬朋友脚本，请刷新 linux.do 页面后重试。" };
  }
}

async function sendExtractActivityMessage(
  tabId: number,
  username: Username,
  step: ActivityRequestStep,
  signal?: AbortSignal
): Promise<ContentScriptActivityResponse> {
  const requestId = `activity:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const taskId = activeSiteDataTask?.taskId;
  try {
    return await runActivityRequest(async (requestSignal) => {
      const warnUnconfirmedCancellation = () => {
        void dredgeRuns.serialize(async () => {
          if (!taskId || lastSiteDataProgress?.taskId !== taskId || (activeSiteDataTask && activeSiteDataTask.taskId !== taskId)) return;
          const session = await loadTimedActivityRefreshSessionState();
          const progress = lastSiteDataProgress;
          if (progress?.taskId !== taskId || progress.taskType !== "activity" || (session.activeRunId && session.activeRunId !== progress.timedRunId)) return;
          const warned: ActivityRefreshTaskProgress = { ...progress,
            cancellationWarning: "当前页面未确认请求取消，后台已停止等待并丢弃迟到结果。刷新 linux.do 页面后可获得完整请求取消能力。" };
          if (activeSiteDataTask?.taskId === taskId) activeSiteDataTask.progress = warned;
          lastSiteDataProgress = warned;
          await saveSiteDataProgressState(warned);
          broadcastSiteDataProgress(warned);
        }).catch(() => undefined);
      };
      const cancel = () => {
        try {
          void Promise.resolve(chrome.tabs.sendMessage(tabId, { type: "linuxdoFriends.cancelActivityRequest", requestId }))
            .then((reply: { ok?: boolean; requestId?: string; cancelled?: boolean } | undefined) => {
              if (reply?.ok && reply.requestId === requestId && typeof reply.cancelled === "boolean") return;
              warnUnconfirmedCancellation();
            }, warnUnconfirmedCancellation);
        } catch {
          warnUnconfirmedCancellation();
        }
      };
      requestSignal.addEventListener("abort", cancel, { once: true });
      try {
        const response = await chrome.tabs.sendMessage(tabId, {
          type: "linuxdoFriends.extractActivity", requestId, username, step: { kind: step.kind, path: step.path }
        }) as ContentScriptActivityResponse | undefined;
        return response ?? { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面没有响应动态刷新请求，请刷新页面后重试。" };
      } finally {
        requestSignal.removeEventListener("abort", cancel);
      }
    }, { signal, timeoutMs: 35_000 });
  } catch (error) {
    const failure = activityRequestFailure(error, "existing_tab");
    if (failure) return { ok: false, reason: failure.reason, error: failure.reason === "timeout" ? "页面请求超过 35 秒未响应，已停止本轮打捞。" : failure.message };
    return { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面未加载佬朋友脚本，请刷新 linux.do 页面后重试。" };
  }
}

async function sendNavigateInPageMessage(tabId: number, url: string): Promise<ContentScriptNavigationResponse> {
  try {
    const response = (await chrome.tabs.sendMessage(tabId, {
      type: "linuxdoFriends.navigateInPage",
      url
    })) as ContentScriptNavigationResponse | undefined;
    return response ?? { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面没有响应跳转请求。" };
  } catch {
    return { ok: false, reason: "unavailable", error: "已打开的 linux.do 页面未加载佬朋友脚本。" };
  }
}

function applyMvpSettingsGuard(settings: Partial<AppState["settings"]>): Partial<AppState["settings"]> {
  return {
    ...settings,
    allowAutoRefresh: false,
    allowInactiveTabFallback: false
  };
}

async function updateSettings(settings: Partial<AppState["settings"]>) {
  if (settings.laoFindsTelegramNotificationsEnabled === true) {
    await requireDataConsent("telegram");
  }
  if (settings.requestStatsAutoSyncEnabled === true) {
    await requireDataConsent("cloudSave");
  }
  if (settings.timedActivityRefreshEnabled === false) {
    const session = await loadTimedActivityRefreshSessionState();
    const task = activeSiteDataTask;
    if (session.activeRunId || task?.progress?.taskType === "activity") {
      await stopActivityRefresh({ runId: session.activeRunId, taskId: task?.taskId }, "timed_disabled");
    }
  }
  let timedActivityRefreshToggle: boolean | undefined;
  let beforeTimedTargetSignature = "";
  let afterTimedTargetSignature = "";
  const nextState = await updateAppState((state) => {
    timedActivityRefreshToggle = settings.timedActivityRefreshEnabled === state.settings.timedActivityRefreshEnabled ? undefined : settings.timedActivityRefreshEnabled;
    beforeTimedTargetSignature = timedActivityTargetSignature(state);
    const next = {
      ...state,
      settings: {
        ...state.settings,
        ...applyMvpSettingsGuard(settings)
      }
    };
    afterTimedTargetSignature = timedActivityTargetSignature(next);
    return next;
  }, Object.keys(settings).every((key) => key === "timedActivityRefreshIntervalMinutes"));
  if (timedActivityRefreshToggle === true) {
    const now = new Date();
    const intervalMs = nextState.settings.timedActivityRefreshIntervalMinutes * 60_000;
    const sessionPatch = {
      activeRunId: undefined,
      enabledAt: now.toISOString(),
      pausedReason: undefined,
      pausedMessage: undefined,
      lastFailureAt: undefined,
      pendingDue: false,
      nextDueAt: new Date(now.getTime() + intervalMs).toISOString()
    };
    await patchTimedActivityRefreshSessionState(
      hasTimedActivityTargets(nextState)
        ? { ...sessionPatch, noTargetAt: undefined, noTargetMessage: undefined }
        : sessionPatch
    );
  } else if (timedActivityRefreshToggle === false) {
    await patchTimedActivityRefreshSessionState({
      activeRunId: undefined,
      controllerSurfaceId: undefined,
      controllerClaimedAt: undefined,
      controllerHeartbeatAt: undefined,
      pendingDue: false
    });
    if (beforeTimedTargetSignature !== afterTimedTargetSignature) {
      await invalidateTimedActivityNoTargetSessionStateIfTargetable(nextState);
    }
  } else if (beforeTimedTargetSignature !== afterTimedTargetSignature) {
    await invalidateTimedActivityNoTargetSessionStateIfTargetable(nextState);
  }
  if (settings.timedActivityRefreshIntervalMinutes !== undefined && timedActivityRefreshToggle !== true) {
    const session = await loadTimedActivityRefreshSessionState();
    const base = Date.parse(session.lastFinishedAt ?? session.enabledAt ?? "");
    await patchTimedActivityRefreshSessionState({
      nextDueAt: new Date((Number.isFinite(base) ? base : Date.now()) + nextState.settings.timedActivityRefreshIntervalMinutes * 60_000).toISOString(),
      pendingDue: false
    });
  }
  await reconcileRequestStatsAutoSyncAlarm();
  return nextState;
}

interface FirefoxSidebarAction {
  open(): Promise<void>;
}

function firefoxSidebarAction(): FirefoxSidebarAction | null {
  const browserApi = (globalThis as typeof globalThis & { browser?: { sidebarAction?: FirefoxSidebarAction } }).browser;
  return browserApi?.sidebarAction ?? null;
}

function assertContentScriptSessionSender(sender: chrome.runtime.MessageSender): void {
  const senderUrl = sender.url ?? sender.tab?.url ?? "";
  try {
    if (new URL(senderUrl).origin === "https://linux.do") return;
  } catch {
    // Fall through to the trusted-sender error.
  }
  throw new Error("Session 状态请求来源不正确。");
}

function registerSessionStorageBroadcast(): void {
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "session") return;
      void broadcastSessionStorageChanges(changes);
    });
  } catch {
    // Tests and older browser surfaces may not expose storage change events.
  }
}

function registerEmojiResourceBroadcast(): void {
  let pendingBroadcast = Promise.resolve();
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      const selected = selectEmojiResourceChanges(changes);
      if (!Object.keys(selected).length) return;
      // A slower tab query must not deliver an older directory after a reset.
      pendingBroadcast = pendingBroadcast.then(() => broadcastEmojiResourceChanges(selected)).catch(() => undefined);
    });
  } catch {
    // Older and test extension surfaces may not expose storage change events.
  }
}

async function broadcastEmojiResourceChanges(changes: Record<string, chrome.storage.StorageChange>): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ url: "https://linux.do/*" });
    await Promise.all(tabs.map(async (tab) => {
      try {
        if (tab.id == null || !tab.url || new URL(tab.url).origin !== "https://linux.do") return;
        await chrome.tabs.sendMessage(tab.id, { type: EMOJI_RESOURCE_CHANGED_MESSAGE, changes });
      } catch {
        // A matching tab can close or not yet have the content script loaded.
      }
    }));
  } catch {
    // New subscribers load the current directory/progress when they mount.
  }
}

async function broadcastSessionStorageChanges(changes: Record<string, chrome.storage.StorageChange>): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ url: "https://linux.do/*" });
    await Promise.all(
      tabs.map(async (tab) => {
        if (tab.id == null) return;
        try {
          await chrome.tabs.sendMessage(tab.id, { type: "sessionStorageChanged", changes });
        } catch {
          // A matching tab may not have the content script loaded yet.
        }
      })
    );
  } catch {
    // Session broadcasts are best effort; readers can reload the current state.
  }
}

function createRequestStatsCounter() {
  const attempts: Array<{ family: RequestStatsFamily; at: Date }> = [];
  const record = (family: RequestStatsFamily, url: string) => {
    if (!isLinuxDoRequestUrl(url)) return;
    attempts.push({ family, at: new Date() });
  };
  return {
    record,
    hasAttempts() {
      return attempts.length > 0;
    },
    apply(state: AppState): AppState {
      let next = state;
      for (const attempt of attempts) {
        next = recordRequestAttempts(next, { family: attempt.family, count: 1, at: attempt.at });
      }
      return next;
    }
  };
}

function applyContentRequestStats<T extends { requestCount?: number; requestAttemptedAts?: string[] }>(
  state: AppState,
  family: RequestStatsFamily,
  response: T
): AppState {
  const requestCount = response.requestCount ?? 0;
  const attemptedAts = Array.isArray(response.requestAttemptedAts) ? response.requestAttemptedAts : [];
  if (attemptedAts.length === 0) return recordRequestAttempts(state, { family, count: requestCount });

  let next = state;
  for (const timestamp of attemptedAts) {
    next = recordRequestAttempts(next, { family, count: 1, at: parseRequestStatsAttemptAt(timestamp) });
  }
  const missingTimestamps = Math.max(0, requestCount - attemptedAts.length);
  return missingTimestamps > 0 ? recordRequestAttempts(next, { family, count: missingTimestamps }) : next;
}

async function persistRequestStats(counter: RequestStatsCounter, generation: number) {
  if (!counter.hasAttempts()) return;
  await persistRequestStatsUpdate(generation, (state) => counter.apply(state));
}

async function persistContentRequestStats(
  family: RequestStatsFamily,
  response: { requestCount?: number; requestAttemptedAts?: string[] } | null,
  generation: number
) {
  if (!response?.requestCount) return;
  await persistRequestStatsUpdate(generation, (state) => applyContentRequestStats(state, family, response));
}

async function persistRequestStatsUpdate(generation: number, updater: (state: AppState) => AppState) {
  await dredgeRuns.serialize(async () => {
    const current = await loadState();
    const next = updater(current);
    if (generation !== stateWriteGeneration) return;
    await saveState(next);
  });
}

function parseRequestStatsAttemptAt(value: string): Date | undefined {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? undefined : new Date(timestamp);
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function isLinuxDoRequestUrl(value: string): boolean {
  try {
    const url = new URL(value, "https://linux.do");
    return url.protocol === "https:" && url.hostname === "linux.do";
  } catch {
    return false;
  }
}

async function updateTimedActivityTargetInputs(updater: (state: AppState) => AppState | Promise<AppState>): Promise<AppState> {
  let beforeSignature = "";
  let afterSignature = "";
  const nextState = await updateAppState(async (state) => {
    beforeSignature = timedActivityTargetSignature(state);
    const next = await updater(state);
    afterSignature = timedActivityTargetSignature(next);
    return next;
  });
  if (beforeSignature !== afterSignature) {
    await invalidateTimedActivityNoTargetSessionStateIfTargetable(nextState);
  }
  return nextState;
}

function timedActivityTargetSignature(state: AppState): string {
  return JSON.stringify(deriveTimedActivityRefreshScopes(state, state.settings.timedActivityRefreshScopeMode));
}

function hasTimedActivityTargets(state: AppState): boolean {
  return deriveTimedActivityRefreshScopes(state, state.settings.timedActivityRefreshScopeMode).length > 0;
}

async function invalidateTimedActivityNoTargetSessionStateIfTargetable(state: AppState) {
  if (hasTimedActivityTargets(state)) {
    await invalidateTimedActivityNoTargetSessionState();
  }
}

async function refreshState(
  run: (state: AppState) => Promise<{ state: AppState; result: AppState["lastSync"] }>
): Promise<BackgroundResponse> {
  const generation = stateWriteGeneration;
  const current = await loadState();
  const { state, result } = await run(current);
  const response = await dredgeRuns.serialize(async () => {
    if (generation !== stateWriteGeneration) return ok(await staleStateWriteResponse("已导入配置，较早的刷新结果已丢弃。"));
    // Interval edits are safe during a round. Retain the latest settings when committing fetched data.
    const latest = await loadState();
    const next = {
      ...state, settings: latest.settings, avatarCache: latest.avatarCache,
      requestStats: mergeRequestStatsDelta(current.requestStats, state.requestStats, latest.requestStats), lastSync: result
    };
    await saveState(next);
    return ok(next);
  });
  if (generation === stateWriteGeneration) {
    const updated = new Set([
      ...Object.keys(state.friendProfiles).filter((username) => state.friendProfiles[username] !== current.friendProfiles[username]),
      ...Object.keys(state.followedUsers).filter((username) => state.followedUsers[username] !== current.followedUsers[username])
    ]);
    if (updated.size) void avatarCacheService.enqueue([...updated]).catch(() => undefined);
  }
  return response;
}

async function updateAppState(updater: (state: AppState) => AppState | Promise<AppState>, preserveRunningRefresh = false): Promise<AppState> {
  const generation = preserveRunningRefresh ? stateWriteGeneration : invalidateStateWriters();
  const current = await loadState();
  const next = await updater(current);
  if (generation !== stateWriteGeneration) {
    return staleStateWriteResponse("已导入配置，较早的本地修改结果已丢弃。");
  }
  await saveState(next);
  return next;
}

function invalidateStateWriters(): number {
  if (activeSiteDataTask?.progress?.taskType === "activity") activeSiteDataTask.controller.abort(new ActivityRequestError("cancelled"));
  stateWriteGeneration += 1;
  return stateWriteGeneration;
}

async function staleStateWriteResponse(message: string): Promise<AppState> {
  const current = await loadState();
  return {
    ...current,
    lastSync: {
      ok: false,
      source: "manual",
      reason: "unavailable",
      message,
      refreshedAt: nowIso()
    }
  };
}

function ok<T>(data: T): BackgroundResponse<T> {
  return { ok: true, data };
}
