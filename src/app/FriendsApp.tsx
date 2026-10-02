import { sendCommand } from "../messages/client";
import type { BeginDredgeRunResult, DredgeRunOutcome } from "../shared/types";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { OverlayPortal, OverlayScope, useAnchoredLayer } from "./FloatingLayer";
import { useModalKeyboardFocus } from "./useModalKeyboardFocus";
import { RetainedActivityPage } from "./RetainedActivityPage";
import { VirtualActivityList } from "./VirtualActivityList";
import { createVirtualActivityListController, type VirtualActivityListController } from "./activityListViewport";
import { useAtom, useSetAtom } from "jotai";
import {
  Check,
  ChevronDown,
  LoaderCircle,
  PanelRightOpen,
  RefreshCw,
  Sparkles,
  Telescope,
  X
} from "lucide-react";
import {
  autoRefreshSessionAtom,
  claimAutoRefreshControllerAtom,
  loadAutoRefreshSessionAtom,
  observeAutoRefreshSessionAtom,
  recordAutoRefreshFinishedAtom,
  registerAutoRefreshSurfaceAtom,
  unregisterAutoRefreshSurfaceAtom,
  updateAutoRefreshEnabledAtom,
  updateAutoRefreshIntervalAtom
} from "../state/autoRefreshAtoms";
import {
  AUTO_REFRESH_HEARTBEAT_MS,
  type FriendStatusAutoRefreshIntervalMinutes,
  type FriendStatusAutoRefreshSession
} from "../storage/autoRefreshSessionStorage";
import { TIMED_ACTIVITY_HEARTBEAT_MS, type TimedActivityRefreshSession } from "../storage/timedActivityRefreshSessionStorage";
import {
  loadTimedActivityRefreshSessionAtom,
  observeTimedActivityRefreshSessionAtom,
  patchTimedActivityRefreshSessionAtom,
  registerTimedActivityRefreshSurfaceAtom,
  timedActivityRefreshSessionAtom,
  unregisterTimedActivityRefreshSurfaceAtom
} from "../state/timedActivityRefreshAtoms";
import {
  addFriendFromKnownUserAtom,
  appStateAtom,
  activateLinuxDoPageTabAtom,
  cacheAvatarsAtom,
  checkForUpdatesAtom,
  clearLaoFindsItemsAtom,
  clearStatusMessageAtom,
  cloudArchiveLocalStateAtom,
  deleteLaoFindsItemAtom,
  identifyCurrentAccountAtom,
  loadCloudArchiveLocalStateAtom,
  loadPageScriptStatusAtom,
  loadingAtom,
  loadSiteDataProgressAtom,
  loadStateAtom,
  loadUpdateCheckAtom,
  lookupFriendProfileAtom,
  observeAppStateAtom,
  observePageScriptStatusAtom,
  observeSiteDataProgressAtom,
  observeUpdateCheckAtom,
  openLinuxDoHomeAtom,
  openActivityLinkAtom,
  openOptionsPageAtom,
  openSidePanelAtom,
  pageScriptStatusAtom,
  refreshFriendActivityForTimedRunAtom,
  refreshFriendActivityAtom,
  refreshFriendProfilesAtom,
  repairLinuxDoPageScriptAtom,
  removeFriendAtom,
  siteDataProgressAtom,
  statusMessageAtom,
  syncFollowsAtom,
  updateFriendAtom,
  updateSettingsAtom,
  updateCheckAtom
} from "../state/atoms";
import { VersionBadge } from "./VersionStatus";
import { StopActivityControl } from "./StopActivityControl";
import { AvatarImageContext } from "./AvatarContext";
import { FriendCandidateList } from "./FriendManagement";
import { FriendNotePreview, type FriendNoteSaveResult } from "./FriendNoteEditor";
import { kindIcon } from "./activityKinds";
import { UserIdentityRow } from "./UserIdentityRow";
import { FilterPopover, type FilterOption } from "./FilterPopover";
import { ActivityCardBody, FeedActivityCard, FeedWaterline } from "./FeedActivityCard";
import { eventHappenedInside, isLinuxDoActivityHref, profileUrl, shouldHandleActivityLinkClick } from "./activityLinks";
import { deriveDredgeProgressDisplay, type DredgeProgressDisplay } from "./dredgeProgress";
import {
  aggregateProgressStateForScope,
  aggregateProgressSnapshotFromState,
  createTimedActivityAggregateRun,
  isProgressForAggregateRun,
  type AggregateActivityProgressSnapshot,
  type TimedActivityAggregateProgressState,
  type TimedActivityAggregateProgressUpdater
} from "./dredgeAggregateProgress";
import {
  AccountDetectTag,
  CloudArchiveTag,
  OptionsPageButton,
  PageScriptStatusBadge,
  RequestStatsSummaryChip,
  SidePanelLauncherButton,
  repairActionForStatus
} from "./HeaderStatusChips";
export { eventHappenedInside, isLinuxDoActivityHref, shouldHandleActivityLinkClick } from "./activityLinks";
import { loadUiSceneAtom, observeUiSceneAtom, uiSceneAtom, updateUiSceneAtom } from "../state/uiSceneAtoms";
import { formatRelativeTime } from "../shared/time";
import { CLOUD_AUTH_STORAGE_KEY } from "../storage/cloudAuthStorage";
import { isStaleRunningSiteDataProgress, SITE_DATA_PROGRESS_RUNNING_TTL_MS } from "../storage/siteDataProgressStorage";
import type {
  ActivityKindFilter,
  ActivityRefreshScope,
  AppState,
  BackgroundResponse,
  FollowedUserInput,
  FriendProfileSummary,
  SiteDataTaskProgress,
  SiteDataTaskTrigger,
  UiSceneState,
  Username
} from "../shared/types";
import { DREDGE_REFRESH_UNAVAILABLE_MESSAGE, deriveDredgeRefreshAvailability, deriveTimedActivityRefreshScopes } from "../domain/activityRefresh";
import { normalizeUsername } from "../domain/friends";
import { deriveRequestStatsView } from "../domain/requestStats";
import {
  type UserIdentityView,
  type FeedRenderEntry,
  type LaoFindsItemView,
  deriveActivityRequestCounts,
  deriveActivityFreshness,
  deriveActivityRefreshScope,
  deriveFeedView,
  deriveFeedUserOptions,
  deriveFollowedCandidates,
  deriveFriendList,
  deriveLaoFindsItems,
  identityForUsername
} from "../popup/selectors";
import "../styles/app.css";

type AppSurface = "side-panel" | "in-page";
const RELATIVE_TIME_TICK_MS = 30_000;
const AUTO_REFRESH_COUNTDOWN_TICK_MS = 1_000;
const TIMED_ACTIVITY_COUNTDOWN_TICK_MS = 1_000;

type AutoRefreshCountdownSchedule = {
  dueAt: number;
  intervalMinutes: FriendStatusAutoRefreshIntervalMinutes;
};

const activityKindOptions: Array<FilterOption<ActivityKindFilter>> = [
  { value: "all", label: "全部", icon: <Sparkles size={15} aria-hidden="true" /> },
  { value: "topic", label: "话题", icon: kindIcon("topic"), tone: "topic" },
  { value: "reply", label: "回复", icon: kindIcon("reply"), tone: "reply" },
  { value: "boost", label: "Boost", icon: kindIcon("boost"), tone: "boost" },
  { value: "reaction", label: "回应", icon: kindIcon("reaction"), tone: "reaction" },
  { value: "like", label: "点赞", icon: kindIcon("like"), tone: "like" }
];

export function FriendsApp({
  friendNoteTooltipPortalTarget,
  scrollContainer,
  surface = "side-panel"
}: {
  friendNoteTooltipPortalTarget?: Element | DocumentFragment;
  scrollContainer?: HTMLElement;
  surface?: AppSurface;
}) {
  const [state] = useAtom(appStateAtom);
  const [loading] = useAtom(loadingAtom);
  const [status, setStatus] = useAtom(statusMessageAtom);
  const [siteDataProgress] = useAtom(siteDataProgressAtom);
  const [pageScriptStatus] = useAtom(pageScriptStatusAtom);
  const [updateCheck] = useAtom(updateCheckAtom);
  const [cloudArchiveLocalState] = useAtom(cloudArchiveLocalStateAtom);
  const [autoRefreshSession] = useAtom(autoRefreshSessionAtom);
  const [timedActivityRefreshSession] = useAtom(timedActivityRefreshSessionAtom);
  const [uiScene] = useAtom(uiSceneAtom);
  const checkForUpdates = useSetAtom(checkForUpdatesAtom);
  const claimAutoRefreshController = useSetAtom(claimAutoRefreshControllerAtom);
  const loadAutoRefreshSession = useSetAtom(loadAutoRefreshSessionAtom);
  const loadTimedActivityRefreshSession = useSetAtom(loadTimedActivityRefreshSessionAtom);
  const loadCloudArchiveLocalState = useSetAtom(loadCloudArchiveLocalStateAtom);
  const loadState = useSetAtom(loadStateAtom);
  const loadPageScriptStatus = useSetAtom(loadPageScriptStatusAtom);
  const loadSiteDataProgress = useSetAtom(loadSiteDataProgressAtom);
  const loadUpdateCheck = useSetAtom(loadUpdateCheckAtom);
  const loadUiScene = useSetAtom(loadUiSceneAtom);
  const lookupFriendProfile = useSetAtom(lookupFriendProfileAtom);
  const observeAppState = useSetAtom(observeAppStateAtom);
  const observePageScriptStatus = useSetAtom(observePageScriptStatusAtom);
  const observeSiteDataProgress = useSetAtom(observeSiteDataProgressAtom);
  const observeUpdateCheck = useSetAtom(observeUpdateCheckAtom);
  const observeAutoRefreshSession = useSetAtom(observeAutoRefreshSessionAtom);
  const observeTimedActivityRefreshSession = useSetAtom(observeTimedActivityRefreshSessionAtom);
  const observeUiScene = useSetAtom(observeUiSceneAtom);
  const addFriendFromKnownUser = useSetAtom(addFriendFromKnownUserAtom);
  const cacheAvatars = useSetAtom(cacheAvatarsAtom);
  const identifyCurrentAccount = useSetAtom(identifyCurrentAccountAtom);
  const openLinuxDoHome = useSetAtom(openLinuxDoHomeAtom);
  const activateLinuxDoPageTab = useSetAtom(activateLinuxDoPageTabAtom);
  const openActivityLink = useSetAtom(openActivityLinkAtom);
  const openOptionsPage = useSetAtom(openOptionsPageAtom);
  const openSidePanel = useSetAtom(openSidePanelAtom);
  const refreshFriendProfiles = useSetAtom(refreshFriendProfilesAtom);
  const refreshFriendActivity = useSetAtom(refreshFriendActivityAtom);
  const refreshFriendActivityForTimedRun = useSetAtom(refreshFriendActivityForTimedRunAtom);
  const repairLinuxDoPageScript = useSetAtom(repairLinuxDoPageScriptAtom);
  const removeFriend = useSetAtom(removeFriendAtom);
  const registerAutoRefreshSurface = useSetAtom(registerAutoRefreshSurfaceAtom);
  const registerTimedActivityRefreshSurface = useSetAtom(registerTimedActivityRefreshSurfaceAtom);
  const recordAutoRefreshFinished = useSetAtom(recordAutoRefreshFinishedAtom);
  const syncFollows = useSetAtom(syncFollowsAtom);
  const updateFriend = useSetAtom(updateFriendAtom);
  const clearStatus = useSetAtom(clearStatusMessageAtom);
  const deleteLaoFindsItem = useSetAtom(deleteLaoFindsItemAtom);
  const clearLaoFindsItems = useSetAtom(clearLaoFindsItemsAtom);
  const unregisterAutoRefreshSurface = useSetAtom(unregisterAutoRefreshSurfaceAtom);
  const unregisterTimedActivityRefreshSurface = useSetAtom(unregisterTimedActivityRefreshSurfaceAtom);
  const patchTimedActivityRefreshSession = useSetAtom(patchTimedActivityRefreshSessionAtom);
  const updateSettings = useSetAtom(updateSettingsAtom);
  const updateAutoRefreshEnabled = useSetAtom(updateAutoRefreshEnabledAtom);
  const updateAutoRefreshInterval = useSetAtom(updateAutoRefreshIntervalAtom);
  const updateUiScene = useSetAtom(updateUiSceneAtom);
  const [appStateLoaded, setAppStateLoaded] = useState(false);
  const [uiSceneLoaded, setUiSceneLoaded] = useState(false);
  const [siteDataProgressLoaded, setSiteDataProgressLoaded] = useState(false);
  const [accountDetecting, setAccountDetecting] = useState(false);
  const [stopFeedbackTarget, setStopFeedbackTarget] = useState<HTMLDivElement | null>(null);
  const [relativeNow, setRelativeNow] = useState(() => Date.now());
  const [progressNow, setProgressNow] = useState(() => Date.now());
  const surfaceIdRef = useRef(`${surface}:${Date.now()}:${Math.random().toString(36).slice(2)}`);
  const feedTopRef = useRef<HTMLElement>(null);
  const findsTopRef = useRef<HTMLElement>(null);
  const [feedViewport] = useState(() => createVirtualActivityListController<string>());
  const [findsViewport] = useState(() => createVirtualActivityListController<string>());
  const manageFocusRef = useRef<HTMLElement | null>(null);
  const { tab, feedKindFilter: kindFilter, feedUserFilter: userFilter, addFriendModalOpen: modalOpen } = uiScene;
  const previousListScene = useRef({ tab, kindFilter, userFilter });
  useLayoutEffect(() => {
    feedViewport.setActive(tab === "feed");
    findsViewport.setActive(tab === "finds");
    const previous = previousListScene.current;
    if (previous.kindFilter !== kindFilter || previous.userFilter !== userFilter) feedViewport.requestTop();
    if (previous.tab === "feed" && tab !== "feed") {
      void updateUiScene({ activityKindPopover: { open: false }, feedUserPopover: { open: false } });
    }
    previousListScene.current = { tab, kindFilter, userFilter };
  }, [tab, kindFilter, userFilter, feedViewport, findsViewport, updateUiScene]);

  useEffect(() => {
    void loadUiScene().finally(() => setUiSceneLoaded(true));
    void loadState().finally(() => setAppStateLoaded(true));
    void loadPageScriptStatus();
    void loadSiteDataProgress().finally(() => setSiteDataProgressLoaded(true));
    void loadUpdateCheck();
    void loadAutoRefreshSession();
    void loadTimedActivityRefreshSession();
    void checkForUpdates();
    const cleanupAppState = observeAppState();
    const cleanupUiScene = observeUiScene();
    const cleanupPageScriptStatus = observePageScriptStatus();
    const cleanupSiteDataProgress = observeSiteDataProgress();
    const cleanupUpdateCheck = observeUpdateCheck();
    const cleanupAutoRefreshSession = observeAutoRefreshSession();
    const cleanupTimedActivityRefreshSession = observeTimedActivityRefreshSession();
    return () => {
      cleanupAppState?.();
      cleanupUiScene?.();
      cleanupPageScriptStatus?.();
      cleanupSiteDataProgress?.();
      cleanupUpdateCheck?.();
      cleanupAutoRefreshSession?.();
      cleanupTimedActivityRefreshSession?.();
    };
  }, [
    checkForUpdates,
    loadAutoRefreshSession,
    loadTimedActivityRefreshSession,
    loadPageScriptStatus,
    loadSiteDataProgress,
    loadState,
    loadUpdateCheck,
    loadUiScene,
    observeAppState,
    observePageScriptStatus,
    observeSiteDataProgress,
    observeUpdateCheck,
    observeAutoRefreshSession,
    observeTimedActivityRefreshSession,
    observeUiScene
  ]);

  useEffect(() => {
    const surfaceId = surfaceIdRef.current;
    void registerAutoRefreshSurface({ surfaceId, surface });
    const heartbeat = window.setInterval(() => {
      void registerAutoRefreshSurface({ surfaceId, surface });
    }, AUTO_REFRESH_HEARTBEAT_MS);
    return () => {
      window.clearInterval(heartbeat);
      void unregisterAutoRefreshSurface(surfaceId);
    };
  }, [registerAutoRefreshSurface, surface, unregisterAutoRefreshSurface]);

  useEffect(() => {
    if (surface !== "side-panel") return;
    const surfaceId = surfaceIdRef.current;
    void registerTimedActivityRefreshSurface(surfaceId);
    const heartbeat = window.setInterval(() => {
      void registerTimedActivityRefreshSurface(surfaceId);
    }, TIMED_ACTIVITY_HEARTBEAT_MS);
    return () => {
      window.clearInterval(heartbeat);
      void unregisterTimedActivityRefreshSurface(surfaceId);
    };
  }, [registerTimedActivityRefreshSurface, surface, unregisterTimedActivityRefreshSurface]);

  useEffect(() => {
    if (!appStateLoaded || state.currentAccount) return;
    void identifyCurrentAccount(true);
  }, [appStateLoaded, identifyCurrentAccount, state.currentAccount]);

  useEffect(() => {
    if (!appStateLoaded) return;
    void loadCloudArchiveLocalState();
  }, [
    appStateLoaded,
    loadCloudArchiveLocalState,
    state.dredgeRules,
    state.friends,
    state.settings.openActivityLinksInPage,
    state.settings.refreshIntervalMinutes,
    state.settings.timedActivityRefreshScopeMode,
    state.settings.timedActivityRefreshIntervalMinutes,
    state.settings.telegramBotToken,
    state.settings.telegramChatId
  ]);

  useEffect(() => {
    if (!appStateLoaded || typeof chrome === "undefined" || !chrome.storage?.onChanged) return undefined;
    const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName !== "local" || !changes[CLOUD_AUTH_STORAGE_KEY]) return;
      void loadCloudArchiveLocalState();
    };
    chrome.storage.onChanged.addListener(listener);
    return () => {
      chrome.storage.onChanged.removeListener?.(listener);
    };
  }, [appStateLoaded, loadCloudArchiveLocalState]);

  useEffect(() => {
    const interval = window.setInterval(() => setRelativeNow(Date.now()), RELATIVE_TIME_TICK_MS);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (siteDataProgress?.status !== "running") {
      setProgressNow(Date.now());
      return undefined;
    }
    const updatedAt = Date.parse(siteDataProgress.updatedAt);
    if (!Number.isFinite(updatedAt)) {
      setProgressNow(Date.now());
      return undefined;
    }
    const expiresIn = updatedAt + SITE_DATA_PROGRESS_RUNNING_TTL_MS - Date.now() + 250;
    if (expiresIn <= 0) {
      setProgressNow(Date.now());
      return undefined;
    }
    const timer = window.setTimeout(() => setProgressNow(Date.now()), expiresIn);
    return () => window.clearTimeout(timer);
  }, [siteDataProgress]);

  const friends = useMemo(() => deriveFriendList(state), [state]);
  const followedCandidates = useMemo(() => deriveFollowedCandidates(state), [state]);
  const feedUserOptions = useMemo(() => tab === "feed" ? deriveFeedUserOptions(state) : [], [tab, state.friends, state.friendProfiles, state.followedUsers, state.avatarCache]);
  const feedView = useMemo(() => tab === "feed" ? deriveFeedView(state, { kind: kindFilter, username: userFilter }) : null,
    [tab, kindFilter, userFilter, state.activity, state.friends, state.friendProfiles, state.followedUsers, state.avatarCache, state.activityFeedWaterlineAt]);
  const laoFindsItems = useMemo(() => tab === "finds" ? deriveLaoFindsItems(state) : [],
    [tab, state.laoFindsItems, state.friends, state.friendProfiles, state.followedUsers, state.avatarCache, state.dredgeRules]);
  const activityRefreshScope = useMemo(() => deriveActivityRefreshScope({ kind: kindFilter, username: userFilter }), [kindFilter, userFilter]);
  const activityRequestCounts = useMemo(() => deriveActivityRequestCounts(state, userFilter), [state, userFilter]);
  const activityFreshness = useMemo(() => deriveActivityFreshness(state, activityRefreshScope), [activityRefreshScope, state]);
  const requestStatsView = useMemo(() => deriveRequestStatsView(state.requestStats, new Date(relativeNow)), [relativeNow, state.requestStats]);
  const profileFreshness = useMemo(() => deriveProfileFreshness(friends), [friends]);
  const visibleSiteDataProgress = useMemo(
    () => (isStaleRunningSiteDataProgress(siteDataProgress, progressNow) ? null : siteDataProgress),
    [progressNow, siteDataProgress]
  );
  const dredgeRefreshAvailability = useMemo(() => deriveDredgeRefreshAvailability(state), [state]);
  const timedActivityAutoRunEnabledRef = useRef(false);
  useEffect(() => {
    timedActivityAutoRunEnabledRef.current = appStateLoaded && surface === "side-panel" && state.settings.timedActivityRefreshEnabled;
  }, [appStateLoaded, state.settings.timedActivityRefreshEnabled, surface]);
  useFriendStatusAutoRefresh({
    autoRefreshSession,
    claimController: claimAutoRefreshController,
    friendsCount: friends.length,
    progress: visibleSiteDataProgress,
    progressLoaded: siteDataProgressLoaded,
    recordFinished: recordAutoRefreshFinished,
    refresh: refreshFriendProfiles,
    surfaceId: surfaceIdRef.current
  });
  const timedActivityRefresh = useTimedActivityRefresh({
    appStateLoaded,
    patchSession: patchTimedActivityRefreshSession,
    progress: visibleSiteDataProgress,
    progressLoaded: siteDataProgressLoaded,
    refresh: refreshFriendActivityForTimedRun,
    session: timedActivityRefreshSession,
    state,
    onManualStatus: setStatus,
    surface,
    autoRunEnabledRef: timedActivityAutoRunEnabledRef,
    surfaceId: surfaceIdRef.current
  });
  const displayDredgeProgress = timedActivityRefresh.aggregateProgress?.progress ?? visibleSiteDataProgress;
  const siteDataTaskRunning = visibleSiteDataProgress?.status === "running" || timedActivityRefresh.aggregateProgress?.progress.status === "running";
  const refreshDisabled = loading || siteDataTaskRunning || friends.length === 0;
  const dredgeProgressDisplay = useMemo(() => deriveDredgeProgressDisplay(displayDredgeProgress), [displayDredgeProgress]);

  useEffect(() => {
    if (!appStateLoaded) return;
    if (userFilter === "all" || state.friends[userFilter]) return;
    void updateUiScene({ feedUserFilter: "all" });
  }, [appStateLoaded, state.friends, updateUiScene, userFilter]);

  useEffect(() => {
    if (surface !== "side-panel") return;
    const avatarUsernames = new Set([
      ...Object.keys(state.friends),
      ...Object.keys(state.followedUsers),
      ...Object.keys(state.friendProfiles)
    ]);
    const missingCachedAvatars = [...avatarUsernames].filter((username) => {
      const sourceUrl = state.friendProfiles[username]?.avatarUrl || state.followedUsers[username]?.avatarUrl;
      return sourceUrl && !state.avatarCache[username];
    });
    if (missingCachedAvatars.length === 0) return;
    void cacheAvatars(missingCachedAvatars);
  }, [cacheAvatars, state.avatarCache, state.followedUsers, state.friendProfiles, state.friends, surface]);

  function jumpToUserFeed(username: Username) {
    feedViewport.requestTop();
    void updateUiScene({ feedUserFilter: username, tab: "feed" });
    clearStatus();
    void refreshVisibleFeedActivity({ kind: kindFilter, usernames: [username] });
  }

  async function refreshVisibleFeedActivity(scope: ActivityRefreshScope) {
    await timedActivityRefresh.suppressPending();
    await refreshFriendActivity(scope);
  }

  function changeTab(nextTab: typeof uiScene.tab) {
    if (nextTab === tab) {
      if (nextTab === "feed") feedViewport.requestTop();
      if (nextTab === "finds") findsViewport.requestTop();
    } else {
      // Freeze the old reading anchor before the shared scroll root shrinks.
      feedViewport.setActive(false);
      findsViewport.setActive(false);
    }
    void updateUiScene({ tab: nextTab, activityKindPopover: { open: false }, feedUserPopover: { open: false } });
    clearStatus();
  }

  function clearFeedFilters() {
    feedViewport.requestTop();
    void updateUiScene({
      feedKindFilter: "all",
      feedUserFilter: "all",
      activityKindPopover: { open: false, query: "" },
      feedUserPopover: { open: false, query: "" }
    });
    clearStatus();
  }

  function openScopeSettings() {
    void updateUiScene({ addFriendModalOpen: false });
    clearStatus();
    void openOptionsPage("#scope");
  }

  async function handleManualIdentifyCurrentAccount() {
    setAccountDetecting(true);
    try {
      await identifyCurrentAccount(false);
    } finally {
      setAccountDetecting(false);
    }
  }

  const openActivityLinksInPage = state.settings.openActivityLinksInPage;
  const handleActivityLinkClick = useCallback((event: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!openActivityLinksInPage || !shouldHandleActivityLinkClick(event) || !isLinuxDoActivityHref(href)) return;
    event.preventDefault();
    void openActivityLink(href);
  }, [openActivityLinksInPage, openActivityLink]);

  const statusAction = status
    ? repairActionForStatus(status, repairLinuxDoPageScript, openLinuxDoHome, () => void openOptionsPage())
    : null;

  return (
    <AvatarImageContext.Provider value={surface === "in-page"}>
      <main className={`shell shell-${surface}`}>
        <div className="sticky-top">
          <header className="header">
            <div className="header-brand">
              <p className="eyebrow">LinuxDo Friends</p>
              <h1>佬朋友</h1>
              <VersionBadge state={updateCheck} />
            </div>
            <div className="header-status">
              <div className="header-actions">
                <RequestStatsSummaryChip today={requestStatsView.today.total} total={requestStatsView.total} onOpen={() => void openOptionsPage("#request-stats")} />
                {surface === "in-page" ? (
                  <SidePanelLauncherButton status={pageScriptStatus} onOpen={() => void openSidePanel()} />
                ) : (
                  <PageScriptStatusBadge
                    status={pageScriptStatus}
                    onActivateTab={(tabId) => void activateLinuxDoPageTab(tabId)}
                    onOpenLinuxDoHome={() => void openLinuxDoHome()}
                    onRepairPageScript={() => void repairLinuxDoPageScript()}
                  />
                )}
                <OptionsPageButton onOpen={() => void openOptionsPage()} />
              </div>
              <div className="header-account-row">
                <AccountDetectTag
                  detecting={accountDetecting}
                  username={state.currentAccount?.username}
                  onDetect={() => void handleManualIdentifyCurrentAccount()}
                />
                <CloudArchiveTag state={cloudArchiveLocalState} onOpen={() => void openOptionsPage("#cloud-backup")} />
              </div>
              {surface === "side-panel" ? (
                <div className="header-operation-row">
                  <TimedActivityRefreshControl
                    disabled={siteDataTaskRunning}
                    dredgeRefreshAvailable={dredgeRefreshAvailability.available}
                    dredgeRefreshUnavailableMessage={dredgeRefreshAvailability.message}
                    now={relativeNow}
                    onManualRefresh={() => void timedActivityRefresh.runNow()}
                    onOpenSettings={() => void openOptionsPage("#lao-finds")}
                    onToggle={(enabled) => {
                      timedActivityAutoRunEnabledRef.current = enabled;
                      void updateSettings({ timedActivityRefreshEnabled: enabled });
                    }}
                    progress={displayDredgeProgress}
                    stopProgress={siteDataProgress}
                    feedbackTarget={stopFeedbackTarget}
                    session={timedActivityRefreshSession}
                    settings={state.settings}
                  />
                </div>
              ) : null}
            </div>
          </header>
          {surface === "side-panel" ? <div ref={setStopFeedbackTarget} className="header-stop-feedback" /> : null}

          <section className="tab-bar" aria-label="视图切换">
            <nav className="tabs" aria-label="视图切换">
              <button className={tab === "friends" ? "active" : ""} onClick={() => changeTab("friends")} type="button">
                佬相好
              </button>
              <button className={tab === "feed" ? "active" : ""} onClick={() => changeTab("feed")} type="button" title={tab === "feed" ? "再次点击回到顶部" : "恢复佬友圈阅读位置"} aria-description={tab === "feed" ? "再次点击回到顶部" : undefined}>
                佬友圈
              </button>
              <button className={tab === "finds" ? "active" : ""} onClick={() => changeTab("finds")} type="button" title={tab === "finds" ? "再次点击回到顶部" : "恢复佬有料阅读位置"} aria-description={tab === "finds" ? "再次点击回到顶部" : undefined}>
                佬有料
              </button>
            </nav>
          </section>

          {status && !modalOpen ? (
            <div className="status" role="status">
              <span>{status}</span>
              {statusAction ? (
                <button className="status-action" type="button" onClick={statusAction.onClick}>
                  {statusAction.label}
                </button>
              ) : null}
              <button className="status-close" type="button" onClick={() => clearStatus()} aria-label="关闭消息">
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>

      {tab === "friends" ? (
        <FriendListTab
          friendNoteTooltipPortalTarget={friendNoteTooltipPortalTarget}
          friends={friends}
          loading={loading}
          now={relativeNow}
          onJumpToFeed={jumpToUserFeed}
          onOpenModal={(event) => { manageFocusRef.current = event.currentTarget; void updateUiScene({ addFriendModalOpen: true }); }}
          onRefresh={() => void refreshFriendProfiles()}
          onAutoRefreshEnabledChange={(enabled) => void updateAutoRefreshEnabled(enabled)}
          onAutoRefreshIntervalChange={(interval) => void updateAutoRefreshInterval(interval)}
          progress={visibleSiteDataProgress}
          profileFreshness={profileFreshness}
          refreshDisabled={refreshDisabled}
          autoRefresh={autoRefreshSession}
        />
      ) : null}
      <RetainedActivityPage active={uiSceneLoaded && tab === "feed"} name="feed">
        <FeedTab
          viewport={feedViewport}
          scrollTarget={scrollContainer ?? window}
          activityFreshness={activityFreshness}
          friendsCount={friends.length}
          feedEntries={feedView?.entries ?? []}
          feedItemsCount={feedView?.count ?? 0}
          feedTopRef={feedTopRef}
          kindFilter={kindFilter}
          now={relativeNow}
          onRefresh={() => void refreshVisibleFeedActivity(activityRefreshScope)}
          onClearFilters={clearFeedFilters}
          onKindFilterChange={(value) => void updateUiScene({ feedKindFilter: value })}
          onOpenActivityLink={handleActivityLinkClick}
          onUserFilterChange={(value) => void updateUiScene({ feedUserFilter: value })}
          onActivityKindPopoverChange={(activityKindPopover) => void updateUiScene({ activityKindPopover })}
          onFeedUserPopoverChange={(feedUserPopover) => void updateUiScene({ feedUserPopover })}
          progress={visibleSiteDataProgress}
          requestCounts={activityRequestCounts}
          refreshDisabled={refreshDisabled}
          scope={activityRefreshScope}
          selectedIdentity={userFilter === "all" ? undefined : identityForUsername(state, userFilter)}
          uiScene={uiScene}
          userFilter={userFilter}
          userOptions={feedUserOptions}
        />
      </RetainedActivityPage>
      <RetainedActivityPage active={uiSceneLoaded && tab === "finds"} name="finds">
        <LaoFindsTab
          viewport={findsViewport}
          scrollTarget={scrollContainer ?? window}
          feedTopRef={findsTopRef}
          items={laoFindsItems}
          now={relativeNow}
          onClearAll={() => void clearLaoFindsItems()}
          onDelete={(id) => void deleteLaoFindsItem(id)}
          onManualRefresh={() => {
            if (surface === "side-panel") {
              void timedActivityRefresh.runNow();
            } else {
              void openSidePanel();
            }
          }}
          onOpenActivityLink={handleActivityLinkClick}
          onOpenRules={() => void openOptionsPage("#lao-finds")}
          dredgeProgress={dredgeProgressDisplay}
          dredgeRefreshAvailable={dredgeRefreshAvailability.available}
          dredgeRefreshUnavailableMessage={dredgeRefreshAvailability.message}
          refreshDisabled={refreshDisabled}
          session={timedActivityRefreshSession}
          surface={surface}
        />
      </RetainedActivityPage>

      {modalOpen ? (
        <AddFriendModal
          restoreFocusRef={manageFocusRef}
          localOverlay={surface === "in-page"}
          candidates={followedCandidates}
          currentAccount={state.currentAccount?.username}
          friends={friends}
          loading={loading}
          query={uiScene.addFriendQuery}
          onAdd={(target, profile) => void addFriendFromKnownUser(target, profile)}
          onClose={() => void updateUiScene({ addFriendModalOpen: false })}
          onQueryChange={(query) => void updateUiScene({ addFriendQuery: query })}
          onLookup={(target) => lookupFriendProfile(target)}
          onOpenLinuxDoHome={() => void openLinuxDoHome()}
          onOpenScopeSettings={openScopeSettings}
          onRepairPageScript={() => void repairLinuxDoPageScript()}
          onRemove={(target) => void removeFriend(target)}
          onUpdateNote={async (target, note) => {
            const response = await updateFriend(target, { note });
            if (!response.ok) return { ok: false, error: response.error };
            return response.data.friends[normalizeUsername(target)]
              ? { ok: true }
              : { ok: false, error: "该用户已不在佬朋友中。" };
          }}
          onSync={() => void syncFollows()}
          status={status}
          tooltipPortalTarget={friendNoteTooltipPortalTarget}
        />
      ) : null}
      </main>
    </AvatarImageContext.Provider>
  );
}

function FriendListTab({
  autoRefresh,
  friendNoteTooltipPortalTarget,
  friends,
  loading,
  now,
  onAutoRefreshEnabledChange,
  onAutoRefreshIntervalChange,
  onJumpToFeed,
  onOpenModal,
  onRefresh,
  progress,
  profileFreshness,
  refreshDisabled
}: {
  autoRefresh: FriendStatusAutoRefreshSession;
  friendNoteTooltipPortalTarget?: Element | DocumentFragment;
  friends: ReturnType<typeof deriveFriendList>;
  loading: boolean;
  now: number;
  onAutoRefreshEnabledChange: (enabled: boolean) => void;
  onAutoRefreshIntervalChange: (interval: FriendStatusAutoRefreshIntervalMinutes) => void;
  onJumpToFeed: (username: Username) => void;
  onOpenModal: React.MouseEventHandler<HTMLButtonElement>;
  onRefresh: () => void;
  progress: SiteDataTaskProgress | null;
  profileFreshness: { label: string; refreshedAt?: string };
  refreshDisabled: boolean;
}) {
  const profileProgress = progress?.taskType === "profiles" ? progress : null;
  const countdown = deriveAutoRefreshCountdown(autoRefresh, now, friends.length > 0);
  return (
    <section>
      <div className="tab-action-row">
        <SplitRefreshButton
          autoRefresh={autoRefresh}
          disabled={refreshDisabled}
          freshness={profileFreshness}
          idleLabel="刷新状态"
          now={now}
          onAutoRefreshEnabledChange={onAutoRefreshEnabledChange}
          onAutoRefreshIntervalChange={onAutoRefreshIntervalChange}
          onRefresh={onRefresh}
          progress={profileProgress}
          progressMatches
          scheduledMeta={countdown}
          warning="自动刷新会按间隔请求所有佬相好状态；遇到验证、限流或正在刷新会跳过。"
        />
        <button className="manage-button" onClick={onOpenModal} disabled={loading} type="button">
          <span className="manage-button-line">佬友</span>
          <span className="manage-button-line">管理</span>
        </button>
      </div>
      {friends.length === 0 ? (
        <p className="empty">还没有佬朋友。可以手动添加用户名，或从已关注列表里快速添加。</p>
      ) : (
        <div className="list">
          {friends.map(({ friend, identity, latestStatus }) => (
            <article className="friend-split-card" key={friend.username}>
              <a className="friend-main-button" href={profileUrl(friend.username)} target="_blank" rel="noreferrer">
                <UserIdentityRow identity={identity} />
                <div className="latest-status">
                  <span>{latestStatus.label}</span>
                  <small>{formatRelativeTime(latestStatus.at, now)}</small>
                </div>
                {friend.note ? (
                  <FriendNotePreview
                    className="friend-note"
                    note={friend.note}
                    surface="side-panel"
                    tooltipPortalTarget={friendNoteTooltipPortalTarget}
                  />
                ) : null}
              </a>
              <button
                className="friend-arrow-button"
                type="button"
                disabled={friend.activityKinds.length === 0}
                onClick={() => onJumpToFeed(friend.username)}
                aria-label={
                  friend.activityKinds.length === 0 ? `@${friend.username} 未选择动态范围` : `查看 @${friend.username} 的朋友圈动态`
                }
                title={friend.activityKinds.length === 0 ? "未选择动态范围" : "筛选朋友圈"}
              >
                ›
              </button>
            </article>
          ))}
        </div>
      )}
      {friends.length > 0 ? <p className="friend-count-footer">共 {friends.length} 位佬朋友</p> : null}
      <div className="tab-bottom-spacer" aria-hidden="true" />
    </section>
  );
}

const feedEntryKey = (entry: FeedRenderEntry) => entry.type === "activity" ? `activity:${entry.item.id}` : entry.id;
const isFeedAnchor = (entry: FeedRenderEntry) => entry.type === "activity";
const findsEntryKey = (entry: LaoFindsItemView) => entry.item.id;

function FeedTab({
  viewport,
  scrollTarget,
  activityFreshness,
  feedTopRef,
  friendsCount,
  feedEntries,
  feedItemsCount,
  kindFilter,
  now,
  onRefresh,
  onClearFilters,
  onActivityKindPopoverChange,
  onFeedUserPopoverChange,
  onKindFilterChange,
  onOpenActivityLink,
  onUserFilterChange,
  progress,
  refreshDisabled,
  requestCounts,
  scope,
  selectedIdentity,
  uiScene,
  userFilter,
  userOptions
}: {
  viewport: VirtualActivityListController<string>;
  scrollTarget: Window | HTMLElement;
  activityFreshness: { label: string; refreshedAt?: string };
  feedTopRef: React.RefObject<HTMLElement | null>;
  friendsCount: number;
  feedEntries: FeedRenderEntry[];
  feedItemsCount: number;
  kindFilter: ActivityKindFilter;
  now: number;
  onRefresh: () => void;
  onClearFilters: () => void;
  onActivityKindPopoverChange: (scene: { open?: boolean; query?: string }) => void;
  onFeedUserPopoverChange: (scene: { open?: boolean; query?: string }) => void;
  onKindFilterChange: (value: ActivityKindFilter) => void;
  onOpenActivityLink: (event: React.MouseEvent<HTMLAnchorElement>, href: string) => void;
  onUserFilterChange: (value: "all" | Username) => void;
  progress: SiteDataTaskProgress | null;
  refreshDisabled: boolean;
  requestCounts: Record<ActivityKindFilter, number>;
  scope: ActivityRefreshScope;
  selectedIdentity?: UserIdentityView;
  uiScene: UiSceneState;
  userFilter: "all" | Username;
  userOptions: UserIdentityView[];
}) {
  const activityProgress = progress?.taskType === "activity" ? progress : null;
  useLayoutEffect(() => { if (feedEntries.length === 0) viewport.clear(); }, [feedEntries.length, viewport]);
  const filtersActive = kindFilter !== "all" || userFilter !== "all";
  const userFilterOptions = useMemo<Array<FilterOption<"all" | Username>>>(
    () => [
      { value: "all", label: "全部", meta: userOptions.length, searchText: "全部 全部佬朋友" },
      ...userOptions.map((identity) => ({
        value: identity.username,
        label: identity.primary,
        content: <UserIdentityRow identity={identity} compact />,
        searchText: `${identity.primary} ${identity.username}`
      }))
    ],
    [userOptions]
  );
  const activityOptions = useMemo(
    () =>
      activityKindOptions.map((option) => ({
        ...option,
        meta: requestCounts[option.value]
      })),
    [requestCounts]
  );
  function scrollFeedToTop() {
    viewport.requestTop();
  }

  return (
    <section ref={feedTopRef} tabIndex={-1} aria-label="佬友圈动态列表" data-activity-page="feed">
      <div className="tab-action-row feed-action-row">
        <button className="refresh-button refresh-button-with-meta feed-refresh-button" onClick={onRefresh} disabled={refreshDisabled} type="button">
          <RefreshButtonContent
            idleLabel="刷新动态"
            idleMetaMode="freshness"
            now={now}
            progress={activityProgress}
            progressMatches={Boolean(activityProgress && sameScope(activityProgress.scope, scope))}
            freshness={activityFreshness}
          />
        </button>
        {filtersActive ? (
          <button className="small-action feed-clear-filter-button" type="button" onClick={onClearFilters}>
            <X size={13} aria-hidden="true" />
            清除筛选
          </button>
        ) : null}
      </div>
      <div className="filters">
        <FilterPopover
          label="类型"
          onChange={onKindFilterChange}
          onOpenChange={(open) => onActivityKindPopoverChange({ open })}
          onQueryChange={(query) => onActivityKindPopoverChange({ query })}
          open={uiScene.activityKindPopover.open}
          options={activityOptions}
          query={uiScene.activityKindPopover.query}
          variant="kind"
          value={kindFilter}
        />
        <FilterPopover
          label="用户"
          onChange={onUserFilterChange}
          onOpenChange={(open) => onFeedUserPopoverChange({ open })}
          onQueryChange={(query) => onFeedUserPopoverChange({ query })}
          open={uiScene.feedUserPopover.open}
          options={userFilterOptions}
          query={uiScene.feedUserPopover.query}
          selectedContent={selectedIdentity ? <UserIdentityRow identity={selectedIdentity} compact /> : undefined}
          variant="user"
          value={userFilter}
        />
      </div>

      {friendsCount === 0 ? (
        <p className="empty">还没有佬朋友，朋友圈暂时空着。</p>
      ) : feedItemsCount === 0 ? (
        <p className="empty">暂无匹配动态。可以刷新动态，或换个筛选条件。</p>
      ) : (
        <VirtualActivityList items={feedEntries} getItemKey={feedEntryKey} isAnchorItem={isFeedAnchor}
          controller={viewport} scrollTarget={scrollTarget} listTopRef={feedTopRef} fallbackFocusRef={feedTopRef}
          label="佬友圈动态" renderItem={({ item: entry }) =>
            entry.type === "waterline" ? (
              <FeedWaterline onBackToTop={scrollFeedToTop} />
            ) : (
              <FeedActivityCard item={entry.item} now={now} onOpenActivityLink={onOpenActivityLink} identity={entry.identity} />
            )
          } />
      )}
      <div className="tab-bottom-spacer" aria-hidden="true" />
    </section>
  );
}

function LaoFindsTab({
  viewport,
  scrollTarget,
  feedTopRef,
  items,
  now,
  onClearAll,
  onDelete,
  onManualRefresh,
  onOpenActivityLink,
  onOpenRules,
  dredgeProgress,
  dredgeRefreshAvailable,
  dredgeRefreshUnavailableMessage,
  refreshDisabled,
  session,
  surface
}: {
  viewport: VirtualActivityListController<string>;
  scrollTarget: Window | HTMLElement;
  feedTopRef: React.RefObject<HTMLElement | null>;
  items: ReturnType<typeof deriveLaoFindsItems>;
  now: number;
  onClearAll: () => void;
  onDelete: (id: string) => void;
  onManualRefresh: () => void;
  onOpenActivityLink: (event: React.MouseEvent<HTMLAnchorElement>, href: string) => void;
  onOpenRules: () => void;
  dredgeProgress: DredgeProgressDisplay;
  dredgeRefreshAvailable: boolean;
  dredgeRefreshUnavailableMessage?: string;
  refreshDisabled: boolean;
  session: TimedActivityRefreshSession;
  surface: AppSurface;
}) {
  useLayoutEffect(() => { if (items.length === 0) viewport.clear(); }, [items.length, viewport]);
  const isSidePanel = surface === "side-panel";
  const manualRefreshDisabled = isSidePanel ? refreshDisabled || !dredgeRefreshAvailable : false;
  const manualRefreshLabel = isSidePanel ? "立即打捞" : "打开侧栏";
  const manualRefreshMeta = isSidePanel
    ? session.lastFinishedAt
      ? `上次 ${formatRelativeTime(session.lastFinishedAt, now)}`
      : "尚未打捞"
    : undefined;
  const manualRefreshTitle = isSidePanel
    ? dredgeRefreshAvailable
      ? "立即按打捞规则刷新并收录佬料"
      : dredgeRefreshUnavailableMessage
    : "打开插件侧栏后打捞";
  const handleClearAll = () => {
    if (items.length === 0) return;
    if (!window.confirm(`确定清空全部 ${items.length} 条佬料吗？`)) return;
    onClearAll();
  };
  return (
    <section ref={feedTopRef} tabIndex={-1} aria-label="佬有料收录列表" data-activity-page="finds">
      <div className="tab-action-row finds-action-row">
        {isSidePanel ? (
          <button className="refresh-button refresh-button-with-meta finds-dredge-button" type="button" onClick={onManualRefresh} disabled={manualRefreshDisabled} title={manualRefreshTitle}>
            <DredgeRefreshButtonContent idleLabel={manualRefreshLabel} idleMeta={manualRefreshMeta} progress={dredgeProgress} />
          </button>
        ) : (
          <button className="small-action finds-open-panel-button" type="button" onClick={onManualRefresh} title={manualRefreshTitle}>
            <PanelRightOpen size={15} aria-hidden="true" />
            {manualRefreshLabel}
          </button>
        )}
        <button className="small-action finds-clear-button" type="button" onClick={handleClearAll} disabled={items.length === 0}>
          <span className="finds-clear-main">清空全部</span>
          <span className="finds-clear-meta">共 {items.length} 条</span>
        </button>
        <button className="small-action finds-rules-button" type="button" onClick={onOpenRules}>
          <span className="finds-rules-line">规则</span>
          <span className="finds-rules-line">配置</span>
        </button>
      </div>
      {!dredgeRefreshAvailable && dredgeRefreshUnavailableMessage ? <p className="finds-action-hint">{dredgeRefreshUnavailableMessage}</p> : null}
      {items.length === 0 ? (
        <p className="empty finds-empty">
          暂时没有佬料。先到设置页新建打捞规则，然后手动刷新佬友圈或开启自动捞料。
        </p>
      ) : (
        <VirtualActivityList items={items} getItemKey={findsEntryKey} controller={viewport}
          scrollTarget={scrollTarget} listTopRef={feedTopRef} fallbackFocusRef={feedTopRef} label="佬有料收录"
          renderItem={({ item: { item, identity, matchedRules } }) => {
            const activityTime = item.activity.occurredAt ?? item.collectedAt;
            const ruleLabel = matchedRules.length ? `命中 ${matchedRules.map((rule) => rule.name).join("、")}` : "规则已删除";
            return (
              <article className="finds-card">
                <div className="finds-card-head">
                  <UserIdentityRow identity={identity} compact />
                  <div className="finds-card-meta">
                    <time dateTime={activityTime}>{formatRelativeTime(activityTime, now)}</time>
                  </div>
                </div>
                <ActivityCardBody item={item.activity} onOpenActivityLink={onOpenActivityLink} />
                <div className="finds-card-foot">
                  <span title={matchedRules.map((rule) => rule.name).join("、")}>
                    {ruleLabel} · {formatRelativeTime(item.collectedAt, now)}打捞
                  </span>
                  <div className="finds-card-actions">
                    <button type="button" onClick={() => onDelete(item.id)}>
                      删除
                    </button>
                  </div>
                </div>
              </article>
            );
          }} />
      )}
      <div className="tab-bottom-spacer" aria-hidden="true" />
    </section>
  );
}

function DredgeRefreshButtonContent({
  idleLabel = "立即打捞",
  idleMeta,
  progress
}: {
  idleLabel?: string;
  idleMeta?: string;
  progress: DredgeProgressDisplay;
}) {
  const metaText = progress.running ? undefined : idleMeta;
  const labelText = progress.running ? (progress.localDetail ?? "打捞中") : idleLabel;
  return (
    <span className={`refresh-button-inner${progress.running ? " is-running" : ""}${metaText ? " has-meta" : ""}`}>
      <span className="refresh-icon-pane" aria-hidden="true">
        {progress.icon === "spinner" ? <LoaderCircle className="spin-icon" size={15} aria-hidden="true" /> : <Telescope size={15} aria-hidden="true" />}
      </span>
      <span className="refresh-button-body">
        <span className="refresh-button-main">
          <span className="refresh-button-label" title={labelText}>
            {labelText}
          </span>
          {metaText ? (
            <span className="refresh-button-meta" title={metaText}>
              {metaText}
            </span>
          ) : null}
        </span>
      </span>
      {progress.running ? (
        <span className="refresh-progress" aria-hidden="true">
          <span className="refresh-progress-track">
            <span style={{ width: `${progress.percent}%` }} />
          </span>
        </span>
      ) : null}
    </span>
  );
}

function TimedActivityRefreshControl({
  disabled,
  dredgeRefreshAvailable,
  dredgeRefreshUnavailableMessage,
  now,
  onManualRefresh,
  onOpenSettings,
  onToggle,
  progress,
  stopProgress,
  feedbackTarget,
  session,
  settings
}: {
  disabled: boolean;
  dredgeRefreshAvailable: boolean;
  dredgeRefreshUnavailableMessage?: string;
  now: number;
  onManualRefresh: () => void;
  onOpenSettings: () => void;
  onToggle: (enabled: boolean) => void;
  progress: SiteDataTaskProgress | null;
  stopProgress?: SiteDataTaskProgress | null;
  feedbackTarget?: HTMLElement | null;
  session: TimedActivityRefreshSession;
  settings: AppState["settings"];
}) {
  const [open, setOpen] = useState(false);
  const [countdownNow, setCountdownNow] = useState(now);
  const layer = useAnchoredLayer({ open, onOpenChange: setOpen, minWidth: 220, maxWidth: 320 });
  const runningProgress = progress?.taskType === "activity" && progress.status === "running" ? progress : null;
  const stoppableProgress = stopProgress?.taskType === "activity" && stopProgress.status === "running" ? stopProgress : runningProgress;
  const stopAvailable = Boolean(session.activeRunId || stoppableProgress);
  const baseModel = deriveTimedActivityRefreshControlModel({ now: countdownNow, progress: runningProgress, session, settings });
  const model = !dredgeRefreshAvailable && !baseModel.spinning
    ? { ...baseModel, copy: "无规则", tone: "waiting" as const, blinking: false, countdownActive: false }
    : baseModel;
  const nextEnabled = settings.timedActivityRefreshEnabled && !session.pausedReason ? false : true;
  const toggleLabel = "启用自动捞料";
  const toggleDisabled = nextEnabled && !dredgeRefreshAvailable;
  const manualRefreshDisabled = disabled || !dredgeRefreshAvailable;

  useEffect(() => {
    setCountdownNow(now);
  }, [now]);

  useEffect(() => {
    if (!model.countdownActive && !runningProgress) return;
    const timer = window.setTimeout(() => setCountdownNow(Date.now()), TIMED_ACTIVITY_COUNTDOWN_TICK_MS);
    return () => window.clearTimeout(timer);
  }, [countdownNow, model.countdownActive, runningProgress]);


  return (
    <section className={`timed-refresh-control timed-refresh-${model.tone}`} aria-label="自动捞料状态">
      <button ref={layer.refs.setReference} className="timed-refresh-main" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls={open ? layer.id : undefined} aria-haspopup="dialog">
        <span className="timed-refresh-icon" aria-hidden="true">
          {model.spinning ? <LoaderCircle className="spin-icon" size={15} /> : <Telescope className={model.blinking ? "timed-refresh-pulse-icon" : undefined} size={15} />}
        </span>
        <span className="timed-refresh-copy" title={!dredgeRefreshAvailable && dredgeRefreshUnavailableMessage ? dredgeRefreshUnavailableMessage : model.copy}>
          {model.copy}
        </span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      <StopActivityControl active={stopAvailable} runId={session.activeRunId ?? stoppableProgress?.timedRunId} taskId={stoppableProgress?.taskId.startsWith("aggregate:") ? undefined : stoppableProgress?.taskId} feedbackTarget={feedbackTarget} />
      {open && layer.portalTarget ? createPortal(
        <div id={layer.id} ref={layer.refs.setFloating} style={layer.floatingStyles} className="refresh-menu timed-refresh-menu" role="dialog" aria-label="自动捞料设置">
          {runningProgress ? <ActivityRequestDetails progress={runningProgress} now={countdownNow} /> : session.activeRunId ? <p className="refresh-menu-warning">打捞尚未结束，可停止当前打捞。</p> : null}
          <button
            className={`refresh-menu-option refresh-menu-option-with-note${settings.timedActivityRefreshEnabled && !session.pausedReason ? " is-selected" : ""}`}
            type="button"
            aria-pressed={settings.timedActivityRefreshEnabled && !session.pausedReason}
            disabled={toggleDisabled}
            title={toggleDisabled ? dredgeRefreshUnavailableMessage : undefined}
            onClick={() => {
              setOpen(false);
              onToggle(nextEnabled);
            }}
          >
            <span className="refresh-menu-label">
              <span className="refresh-menu-label-main">{toggleLabel}</span>
              <span className="refresh-menu-label-note">需保持插件界面前台显示</span>
            </span>
            <span className="refresh-menu-check" aria-hidden="true">
              {settings.timedActivityRefreshEnabled && !session.pausedReason ? <Check size={16} /> : null}
            </span>
          </button>
          <button
            className="refresh-menu-option"
            type="button"
            disabled={manualRefreshDisabled}
            title={!dredgeRefreshAvailable ? dredgeRefreshUnavailableMessage : undefined}
            onClick={() => {
              setOpen(false);
              onManualRefresh();
            }}
          >
            <span>立即打捞</span>
            <Telescope size={15} aria-hidden="true" />
          </button>
          <div className="refresh-menu-group">
            <button
              className="refresh-menu-option refresh-menu-option-no-icon"
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
            >
              <span>规则配置</span>
            </button>
          </div>
        </div>, layer.portalTarget
      ) : null}
    </section>
  );
}

function deriveTimedActivityRefreshControlModel({
  now,
  progress,
  session,
  settings
}: {
  now: number;
  progress: SiteDataTaskProgress | null;
  session: TimedActivityRefreshSession;
  settings: AppState["settings"];
}) {
  if (progress?.status === "running" || session.activeRunId) {
    const display = deriveDredgeProgressDisplay(progress);
    return {
      copy: display.globalCopy ?? "打捞中 0%",
      tone: "running",
      spinning: true,
      blinking: false,
      countdownActive: false
    };
  }
  if (!settings.timedActivityRefreshEnabled) {
    return { copy: "未开启", tone: "idle", spinning: false, blinking: false, countdownActive: false };
  }
  if (session.pausedReason) {
    return { copy: "已暂停", tone: "paused", spinning: false, blinking: false, countdownActive: false };
  }
  if (session.pendingDue) {
    return { copy: "等待空闲", tone: "waiting", spinning: false, blinking: true, countdownActive: false };
  }
  if (session.noTargetMessage) {
    return { copy: "无规则", tone: "waiting", spinning: false, blinking: false, countdownActive: false };
  }
  const intervalMs = settings.timedActivityRefreshIntervalMinutes * 60_000;
  const dueAt = deriveTimedActivityDueAt(session, intervalMs, now);
  const remainingMs = Math.max(0, dueAt - now);
  return {
    copy: remainingMs <= 0 ? "即将打捞" : `下次打捞 ${formatLongCountdown(remainingMs)}`,
    tone: "waiting",
    spinning: false,
    blinking: true,
    countdownActive: true
  };
}

function ActivityRequestDetails({ progress, now }: { progress: Extract<SiteDataTaskProgress, { taskType: "activity" }>; now: number }) {
  const startedAt = parseTimestamp(progress.requestStartedAt);
  const waitedSeconds = startedAt === undefined ? undefined : Math.max(0, Math.floor((now - startedAt) / 1000));
  return <div className="timed-refresh-request-details" role="status">
    <p>已完成 {Math.min(progress.completed, progress.total)}／{progress.total}</p>
    <p>{progress.phase === "notifications" ? "正在发送通知" : progress.currentLabel ? `正在请求：${progress.currentLabel}` : "正在准备请求"}</p>
    {progress.source && progress.phase !== "notifications" ? <p>{progress.source === "existing_tab" ? "页面请求" : "后台请求"}</p> : null}
    {waitedSeconds !== undefined ? <p>已等待 {waitedSeconds} 秒</p> : null}
    {waitedSeconds !== undefined && waitedSeconds >= 15 ? <p className="refresh-menu-warning">响应较慢，可继续等待或停止。</p> : null}
  </div>;
}

function SplitRefreshButton({
  autoRefresh,
  disabled,
  freshness,
  idleLabel,
  now,
  onAutoRefreshEnabledChange,
  onAutoRefreshIntervalChange,
  onRefresh,
  progress,
  progressMatches,
  scheduledMeta,
  warning
}: {
  autoRefresh: FriendStatusAutoRefreshSession;
  disabled: boolean;
  freshness: { label: string; refreshedAt?: string };
  idleLabel: string;
  now: number;
  onAutoRefreshEnabledChange: (enabled: boolean) => void;
  onAutoRefreshIntervalChange: (interval: FriendStatusAutoRefreshIntervalMinutes) => void;
  onRefresh: () => void;
  progress: SiteDataTaskProgress | null;
  progressMatches: boolean;
  scheduledMeta?: AutoRefreshCountdownSchedule;
  warning: string;
}) {
  const [open, setOpen] = useState(false);
  const layer = useAnchoredLayer({ open, onOpenChange: setOpen, minWidth: 220, maxWidth: 320 });


  return (
    <div className="split-refresh">
      <button className="refresh-button refresh-button-with-meta split-refresh-main" onClick={onRefresh} disabled={disabled} type="button">
        <RefreshButtonContent
          idleLabel={idleLabel}
          idleMetaMode="freshness"
          now={now}
          progress={progress}
          progressMatches={progressMatches}
          freshness={freshness}
          scheduledMeta={scheduledMeta}
        />
      </button>
      <button
        ref={layer.refs.setReference}
        className={`split-refresh-toggle${autoRefresh.enabled ? " active" : ""}`}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open} aria-controls={open ? layer.id : undefined} aria-haspopup="dialog"
        aria-label="自动刷新设置"
      >
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && layer.portalTarget ? createPortal(
        <div id={layer.id} ref={layer.refs.setFloating} style={layer.floatingStyles} className="refresh-menu" role="dialog" aria-label="自动刷新设置">
          <button
            className="refresh-menu-option"
            type="button"
            onClick={() => onAutoRefreshEnabledChange(!autoRefresh.enabled)}
            aria-pressed={autoRefresh.enabled}
          >
            <span>启用自动刷新</span>
            {autoRefresh.enabled ? <Check size={16} aria-hidden="true" /> : null}
          </button>
          <div className="refresh-menu-group" role="radiogroup" aria-label="自动刷新间隔">
            {([1, 10, 30] as const).map((interval) => (
              <button
                className="refresh-menu-option"
                key={interval}
                type="button"
                role="radio"
                aria-checked={autoRefresh.intervalMinutes === interval}
                onClick={() => onAutoRefreshIntervalChange(interval)}
              >
                <span>{interval} 分钟</span>
                {autoRefresh.intervalMinutes === interval ? <Check size={16} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
          <p className="refresh-menu-warning">{warning}</p>
        </div>, layer.portalTarget
      ) : null}
    </div>
  );
}

function useFriendStatusAutoRefresh({
  autoRefreshSession,
  claimController,
  friendsCount,
  progress,
  progressLoaded,
  recordFinished,
  refresh,
  surfaceId
}: {
  autoRefreshSession: FriendStatusAutoRefreshSession;
  claimController: (surfaceId: string) => Promise<FriendStatusAutoRefreshSession>;
  friendsCount: number;
  progress: SiteDataTaskProgress | null;
  progressLoaded: boolean;
  recordFinished: (finishedAt: string) => Promise<void>;
  refresh: () => Promise<void>;
  surfaceId: string;
}) {
  const refreshInFlightRef = useRef(false);
  const lastFinishedProgressRef = useRef<string | undefined>(undefined);
  const latestProfileFinishedAtRef = useRef<string | undefined>(undefined);
  const skippedDueWhileRunningRef = useRef(false);

  useEffect(() => {
    if (progress?.status === "running" || !progress?.finishedAt) return;
    if (progress.taskType === "profiles") {
      latestProfileFinishedAtRef.current = progress.finishedAt;
    }
    const shouldRecordAnchor = progress.taskType === "profiles" || skippedDueWhileRunningRef.current;
    if (!shouldRecordAnchor) return;
    skippedDueWhileRunningRef.current = false;
    if (lastFinishedProgressRef.current === progress.finishedAt) return;
    lastFinishedProgressRef.current = progress.finishedAt;
    void recordFinished(progress.finishedAt);
  }, [progress, recordFinished]);

  useEffect(() => {
    if (!progressLoaded) return;
    if (!autoRefreshSession.enabled || friendsCount === 0) return;
    if (autoRefreshSession.controllerSurfaceId && autoRefreshSession.controllerSurfaceId !== surfaceId) return;
    let cancelled = false;
    const intervalMs = autoRefreshSession.intervalMinutes * 60_000;
    const anchor = Date.parse(autoRefreshSession.lastFinishedAt ?? autoRefreshSession.enabledAt ?? "");
    const elapsed = Number.isFinite(anchor) ? Date.now() - anchor : intervalMs;
    const delay = Math.max(0, intervalMs - elapsed);
    if (progress?.status === "running") {
      const skipTimer = window.setTimeout(() => {
        if (!cancelled) skippedDueWhileRunningRef.current = true;
      }, delay);
      return () => {
        cancelled = true;
        window.clearTimeout(skipTimer);
      };
    }
    const timer = window.setTimeout(() => {
      void (async () => {
        if (cancelled || refreshInFlightRef.current) return;
        if (progress?.status === "running") return;
        const claimed = await claimController(surfaceId);
        if (cancelled || claimed.controllerSurfaceId !== surfaceId || !claimed.controllerHeartbeatAt) return;
        const startedAt = Date.now();
        refreshInFlightRef.current = true;
        try {
          await refresh();
        } finally {
          refreshInFlightRef.current = false;
          const finishedAt = latestProfileFinishedAtRef.current;
          const finishedTime = finishedAt ? Date.parse(finishedAt) : Number.NaN;
          const fallbackFinishedAt = Number.isFinite(finishedTime) && finishedTime >= startedAt ? finishedAt : undefined;
          const recordedFinishedAt = fallbackFinishedAt ?? new Date().toISOString();
          if (!cancelled && lastFinishedProgressRef.current !== recordedFinishedAt) void recordFinished(recordedFinishedAt);
        }
      })();
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [autoRefreshSession, claimController, friendsCount, progress, progressLoaded, recordFinished, refresh, surfaceId]);
}

function useTimedActivityRefresh({
  appStateLoaded,
  patchSession,
  progress,
  progressLoaded,
  refresh,
  session,
  state,
  onManualStatus,
  surface,
  autoRunEnabledRef,
  surfaceId
}: {
  appStateLoaded: boolean;
  patchSession: (patch: Partial<TimedActivityRefreshSession>) => Promise<TimedActivityRefreshSession>;
  progress: SiteDataTaskProgress | null;
  progressLoaded: boolean;
  refresh: (scope: ActivityRefreshScope, timedRunId: string, trigger: SiteDataTaskTrigger) => Promise<BackgroundResponse<AppState> | void>;
  session: TimedActivityRefreshSession;
  state: AppState;
  onManualStatus?: (message: string | null) => void;
  surface: AppSurface;
  autoRunEnabledRef: React.MutableRefObject<boolean>;
  surfaceId: string;
}) {
  const refreshInFlightRef = useRef(false);
  const attemptRef = useRef<LocalDredgeAttempt | null>(null);
  const [runRevision, setRunRevision] = useState(0);
  const retryNotBeforeRef = useRef(0);
  const onSettled = (retryBegin: boolean) => {
    retryNotBeforeRef.current = retryBegin ? Date.now() + 15_000 : 0;
    setRunRevision((revision) => revision + 1);
  };
  const pendingDueRef = useRef(false);
  const latestRef = useRef({ progress, session, state });
  const aggregateProgressRef = useRef<TimedActivityAggregateProgressState | null>(null);
  const [aggregateProgress, setAggregateProgress] = useState<AggregateActivityProgressSnapshot | null>(null);

  function updateAggregateProgress(state: TimedActivityAggregateProgressState | null) {
    aggregateProgressRef.current = state;
    setAggregateProgress(state ? aggregateProgressSnapshotFromState(state) : null);
  }

  useEffect(() => {
    latestRef.current = { progress, session, state };
    if (session.pendingDue) pendingDueRef.current = true;
  }, [progress, session, state]);

  useEffect(() => {
    const aggregate = aggregateProgressRef.current;
    if (!aggregate || !isProgressForAggregateRun(progress, aggregate.run.runId)) return;
    setAggregateProgress(aggregateProgressSnapshotFromState(aggregate, progress));
  }, [progress]);

  useEffect(() => {
    const attempt = attemptRef.current;
    if (attempt?.runId && session.activeRunId !== attempt.runId) {
      attempt.controller.abort();
      attemptRef.current = null;
      refreshInFlightRef.current = false;
      pendingDueRef.current = false;
      setRunRevision((revision) => revision + 1);
    }
    const aggregate = aggregateProgressRef.current;
    if (!aggregate || session.activeRunId === aggregate.run.runId) return;
    updateAggregateProgress(null);
  }, [session.activeRunId]);

  useEffect(() => () => {
    attemptRef.current?.controller.abort();
    attemptRef.current = null;
    refreshInFlightRef.current = false;
  }, []);

  const enabled = appStateLoaded && progressLoaded && surface === "side-panel" && state.settings.timedActivityRefreshEnabled;
  const intervalMinutes = state.settings.timedActivityRefreshIntervalMinutes;
  const scopeMode = state.settings.timedActivityRefreshScopeMode;
  const controllerSurfaceId = session.controllerSurfaceId;
  const pausedReason = session.pausedReason;
  const lastFinishedAt = session.lastFinishedAt;
  const enabledAt = session.enabledAt;
  const nextDueAt = session.nextDueAt;

  useEffect(() => {
    if (!enabled) return;
    if (pausedReason) return;
    if (controllerSurfaceId && controllerSurfaceId !== surfaceId) return;
    if (refreshInFlightRef.current) return;
    const intervalMs = state.settings.timedActivityRefreshIntervalMinutes * 60_000;
    const dueAt = deriveTimedActivityDueAt(latestRef.current.session, intervalMs);
    const delay = Math.max(0, dueAt - Date.now(), retryNotBeforeRef.current - Date.now());
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        if (cancelled) return;
        if (!autoRunEnabledRef.current || !latestRef.current.state.settings.timedActivityRefreshEnabled) return;
        const latestIntervalMs = latestRef.current.state.settings.timedActivityRefreshIntervalMinutes * 60_000;
        if (deriveTimedActivityDueAt(latestRef.current.session, latestIntervalMs) > Date.now()) return;
        if (refreshInFlightRef.current || latestRef.current.progress?.status === "running") {
          markTimedActivityPending(pendingDueRef, latestRef.current.session, patchSession);
          return;
        }
        await runTimedActivityRefresh({
          trigger: "timed",
          onAggregateProgress: updateAggregateProgress,
          onSettled,
          patchSession,
          refresh,
          shouldRun: () => autoRunEnabledRef.current && latestRef.current.state.settings.timedActivityRefreshEnabled,
          surfaceId,
          attemptRef,
          refreshInFlightRef
        });
      })();
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    autoRunEnabledRef,
    runRevision,
    controllerSurfaceId,
    enabled,
    enabledAt,
    intervalMinutes,
    lastFinishedAt,
    nextDueAt,
    patchSession,
    pausedReason,
    refresh,
    scopeMode,
    surfaceId,
    state.settings.timedActivityRefreshIntervalMinutes,
  ]);

  useEffect(() => {
    if (!enabled) return;
    if (pausedReason) return;
    if (controllerSurfaceId && controllerSurfaceId !== surfaceId) return;
    if (!pendingDueRef.current && !session.pendingDue) return;
    if (progress?.status === "running" || refreshInFlightRef.current || retryNotBeforeRef.current > Date.now()) return;
    const intervalMs = state.settings.timedActivityRefreshIntervalMinutes * 60_000;
    if (deriveTimedActivityDueAt(latestRef.current.session, intervalMs) > Date.now()) return;
    if (!autoRunEnabledRef.current || !latestRef.current.state.settings.timedActivityRefreshEnabled) return;
    pendingDueRef.current = false;
    void runTimedActivityRefresh({
      trigger: "timed",
      onAggregateProgress: updateAggregateProgress,
      onSettled,
      patchSession,
      refresh,
      shouldRun: () => autoRunEnabledRef.current && latestRef.current.state.settings.timedActivityRefreshEnabled,
      surfaceId,
      attemptRef,
      refreshInFlightRef
    });
  }, [
    autoRunEnabledRef,
    runRevision,
    controllerSurfaceId,
    enabled,
    patchSession,
    pausedReason,
    progress?.status,
    refresh,
    session.pendingDue,
    surfaceId,
  ]);

  function runNow() {
    if (surface !== "side-panel") {
      onManualStatus?.("请打开插件侧栏后再打捞。");
      return Promise.resolve();
    }
    if (refreshInFlightRef.current || latestRef.current.progress?.status === "running") {
      onManualStatus?.("已有刷新正在进行。");
      return Promise.resolve();
    }
    return runTimedActivityRefresh({
      trigger: "manual",
      onAggregateProgress: updateAggregateProgress,
      onSettled,
      onManualStatus,
      patchSession,
      refresh,
      surfaceId,
      attemptRef,
      refreshInFlightRef
    });
  }

  async function suppressPending() {
    if (!enabled) return;
    const latest = latestRef.current;
    if (latest.session.pausedReason) return;
    const intervalMs = latest.state.settings.timedActivityRefreshIntervalMinutes * 60_000;
    const dueAt = deriveTimedActivityDueAt(latest.session, intervalMs);
    if (!pendingDueRef.current && !latest.session.pendingDue && dueAt > Date.now()) return;
    pendingDueRef.current = false;
    const nextSession = await patchSession({
      nextDueAt: new Date(Date.now() + intervalMs).toISOString(),
      pendingDue: false
    });
    latestRef.current = { ...latestRef.current, session: nextSession };
  }

  return { aggregateProgress, runNow, suppressPending };
}

interface LocalDredgeAttempt {
  controller: AbortController;
  runId?: string;
}

async function runTimedActivityRefresh({
  onSettled,
  onAggregateProgress,
  onManualStatus,
  patchSession,
  refresh,
  refreshInFlightRef,
  attemptRef,
  shouldRun,
  surfaceId,
  trigger
}: {
  trigger: SiteDataTaskTrigger;
  onSettled?: (retryBegin: boolean) => void;
  onAggregateProgress?: TimedActivityAggregateProgressUpdater;
  onManualStatus?: (message: string | null) => void;
  patchSession: (patch: Partial<TimedActivityRefreshSession>) => Promise<TimedActivityRefreshSession>;
  refresh: (scope: ActivityRefreshScope, timedRunId: string, trigger: SiteDataTaskTrigger) => Promise<BackgroundResponse<AppState> | void>;
  refreshInFlightRef?: React.MutableRefObject<boolean>;
  attemptRef: React.MutableRefObject<LocalDredgeAttempt | null>;
  shouldRun?: () => boolean;
  surfaceId: string;
}) {
  const localRefreshInFlightRef = refreshInFlightRef ?? { current: false };
  const reportManualStatus = (message: string | null) => {
    if (trigger === "manual") onManualStatus?.(message);
  };
  if (localRefreshInFlightRef.current) {
    reportManualStatus("已有刷新正在进行。");
    return;
  }
  if (shouldRun && !shouldRun()) return;
  const attempt: LocalDredgeAttempt = { controller: new AbortController() };
  attemptRef.current = attempt;
  const signal = attempt.controller.signal;
  const wait = <T,>(promise: Promise<T>) => waitForDredgeResult(promise, signal);
  localRefreshInFlightRef.current = true;
  reportManualStatus(null);
  let runId: string | undefined;
  let retryBegin = false;
  let finished = false;
  const finish = async (outcome: DredgeRunOutcome, message?: string, reason?: TimedActivityRefreshSession["pausedReason"]) => {
    if (!runId || finished || signal.aborted) return;
    const response = await wait(sendCommand<TimedActivityRefreshSession>({ type: "finishDredgeRun", runId, outcome, message, reason }));
    if (!response.ok) throw new Error(response.error);
    finished = true;
  };
  try {
    const begun = await wait(sendCommand<BeginDredgeRunResult>({ type: "beginDredgeRun", surfaceId, trigger }).then((response) => {
      // An unmounted surface must release a round even if its begin reply arrives late.
      if (signal.aborted && response.ok && response.data.runId) void sendCommand({ type: "finishDredgeRun", runId: response.data.runId, outcome: "cancel" });
      return response;
    }));
    if (!begun.ok) { retryBegin = true; reportManualStatus(begun.error); return; }
    const { state, scopes, startedAt: runStartedAt } = begun.data;
    runId = begun.data.runId;
    attempt.runId = runId;
    if (!runId || !runStartedAt) { reportManualStatus(DREDGE_REFRESH_UNAVAILABLE_MESSAGE); return; }
    if (shouldRun && !shouldRun()) { await finish("cancel"); return; }
    const aggregateRun = createTimedActivityAggregateRun(state, scopes, runId, runStartedAt, trigger);
    for (const [scopeIndex, scope] of scopes.entries()) {
      onAggregateProgress?.(aggregateProgressStateForScope(aggregateRun, scopeIndex, 0, new Date().toISOString()));
      const response = await wait(refresh(scope, runId, trigger));
      if (!(await wait(timedRunStillActive(patchSession, runId)))) return;
      if (response && !response.ok) {
        reportManualStatus(response.error);
        if (isBusyRefreshError(response.error)) {
          await finish("busy");
          return;
        }
        const reason = isTimedActivityPauseReason(response.reason) ? response.reason : "unavailable";
        await finish("failure", response.error, reason);
        return;
      }
      const lastSync = response?.ok ? response.data.lastSync : undefined;
      if (lastSync && !lastSync.ok && isBusyRefreshError(lastSync.message)) {
        reportManualStatus(lastSync.message);
        await finish("busy");
        return;
      }
      if (lastSync && !lastSync.ok && isTimedActivityPauseReason(lastSync.reason)) {
        reportManualStatus(lastSync.message);
        await finish("failure", lastSync.message, lastSync.reason);
        return;
      }
      onAggregateProgress?.(
        aggregateProgressStateForScope(aggregateRun, scopeIndex, aggregateRun.scopeTotals[scopeIndex] ?? 0, new Date().toISOString())
      );
    }
    if (!(await wait(timedRunStillActive(patchSession, runId)))) return;
    if (deriveTimedActivityRefreshScopes(state, "rules").length > 0) {
      const advanceResponse = await wait(sendCommand<AppState>({ type: "completeRuleDerivedLaoFindsDredge", startedAt: runStartedAt, scopes, trigger, runId }));
      if (advanceResponse && !advanceResponse.ok) {
        reportManualStatus(advanceResponse.error);
        await finish("failure", advanceResponse.error, "unavailable");
        return;
      }
    }
    await finish("success");
    reportManualStatus(null);
  } catch (error) {
    if (signal.aborted) return;
    const message = error instanceof Error ? error.message : "打捞异常中断。";
    retryBegin = !runId;
    reportManualStatus(message);
    await finish("failure", message, "unavailable").catch(() => undefined);
  } finally {
    // Cleanup never waits for a lost message and only targets this backend round.
    if (runId && !finished) void sendCommand({ type: "finishDredgeRun", runId, outcome: "cancel" }).catch(() => undefined);
    if (attemptRef.current === attempt) {
      attemptRef.current = null;
      onAggregateProgress?.(null);
      localRefreshInFlightRef.current = false;
      onSettled?.(retryBegin);
    }
  }
}

function waitForDredgeResult<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException("打捞已停止", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException("打捞已停止", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function timedRunStillActive(patchSession: (patch: Partial<TimedActivityRefreshSession>) => Promise<TimedActivityRefreshSession>, runId: string) {
  const latest = await patchSession({});
  return latest.activeRunId === runId;
}

function markTimedActivityPending(
  pendingDueRef: React.MutableRefObject<boolean>,
  session: TimedActivityRefreshSession,
  patchSession: (patch: Partial<TimedActivityRefreshSession>) => Promise<TimedActivityRefreshSession>
) {
  pendingDueRef.current = true;
  if (!session.pendingDue) void patchSession({ pendingDue: true });
}

function deriveTimedActivityDueAt(session: TimedActivityRefreshSession, intervalMs: number, now = Date.now()) {
  const nextDue = parseTimestamp(session.nextDueAt);
  if ((session.pendingDue || session.noTargetAt) && nextDue !== undefined) return nextDue;
  const lastFinished = parseTimestamp(session.lastFinishedAt);
  if (lastFinished !== undefined) return lastFinished + intervalMs;
  if (nextDue !== undefined) return nextDue;
  const enabledAt = parseTimestamp(session.enabledAt);
  if (enabledAt !== undefined) return enabledAt + intervalMs;
  return now;
}

function parseTimestamp(value: string | undefined) {
  const timestamp = Date.parse(value ?? "");
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function isBusyRefreshError(message: string) {
  return message.includes("已有刷新正在进行");
}

function isTimedActivityPauseReason(reason: unknown): reason is NonNullable<TimedActivityRefreshSession["pausedReason"]> {
  return reason === "challenge" || reason === "blocked" || reason === "rate_limited" || reason === "unavailable" || reason === "network_error" || reason === "timeout";
}


function RefreshButtonContent({
  freshness,
  idleLabel,
  idleMetaMode,
  now,
  progress,
  progressMatches,
  scheduledMeta
}: {
  freshness: { label: string; refreshedAt?: string };
  idleLabel: string;
  idleMetaMode: "hidden" | "freshness";
  now: number;
  progress: SiteDataTaskProgress | null;
  progressMatches: boolean;
  scheduledMeta?: AutoRefreshCountdownSchedule;
}) {
  const [countdownNow, setCountdownNow] = useState(now);
  const visibleProgress = progress && progress.status === "running" && progressMatches ? progress : null;
  const visibleSchedule = !visibleProgress ? scheduledMeta : undefined;
  const renderNow = visibleSchedule ? countdownNow : now;
  useEffect(() => {
    setCountdownNow(now);
  }, [now]);
  useEffect(() => {
    if (!visibleSchedule) return;
    const interval = window.setInterval(() => setCountdownNow(Date.now()), AUTO_REFRESH_COUNTDOWN_TICK_MS);
    return () => window.clearInterval(interval);
  }, [visibleSchedule]);
  const percent = visibleProgress?.total ? Math.round((visibleProgress.completed / visibleProgress.total) * 100) : 0;
  const idleMeta =
    idleMetaMode === "hidden"
      ? ""
      : freshness.refreshedAt
        ? `${formatRelativeTime(freshness.refreshedAt, renderNow)}已刷新`
        : idleLabel === "刷新动态"
          ? "未曾刷新"
          : freshness.label;
  const progressText = visibleProgress ? (visibleProgress.currentLabel ?? idleLabel) : idleLabel;
  const scheduleMeta = visibleSchedule ? deriveAutoRefreshCountdownText(visibleSchedule, renderNow) : undefined;
  const metaText = visibleProgress ? "" : scheduleMeta?.label ?? idleMeta;
  const titleText = visibleProgress
    ? progressText
    : scheduleMeta
      ? scheduleMeta.title
    : freshness.refreshedAt
      ? `${freshness.label}，${formatRelativeTime(freshness.refreshedAt, renderNow)}已刷新`
      : freshness.label;
  return (
    <span className={`refresh-button-inner${visibleProgress ? " is-running" : ""}${visibleSchedule ? " is-scheduled" : ""}${metaText ? " has-meta" : ""}`}>
      <span className="refresh-icon-pane" aria-hidden="true">
        {visibleProgress ? (
          <LoaderCircle className="spin-icon" size={15} aria-hidden="true" />
        ) : (
          <RefreshCw className={visibleSchedule ? "auto-refresh-wait-icon" : undefined} size={15} aria-hidden="true" />
        )}
      </span>
      <span className="refresh-button-body">
        <span className="refresh-button-main">
          <span className="refresh-button-label" title={visibleProgress ? progressText : undefined}>
            {visibleProgress ? progressText : idleLabel}
          </span>
          {metaText ? (
            <span className="refresh-button-meta" title={titleText}>
              {metaText}
            </span>
          ) : null}
        </span>
      </span>
      {visibleProgress ? (
        <span className="refresh-progress" aria-hidden="true">
          <span className="refresh-progress-track">
            <span style={{ width: `${percent}%` }} />
          </span>
        </span>
      ) : null}
    </span>
  );
}


function AddFriendModal({
  restoreFocusRef,
  localOverlay = false,
  candidates,
  currentAccount,
  friends,
  loading,
  query,
  onAdd,
  onClose,
  onQueryChange,
  onLookup,
  onOpenLinuxDoHome,
  onOpenScopeSettings,
  onRepairPageScript,
  onRemove,
  onUpdateNote,
  onSync,
  status,
  tooltipPortalTarget
}: {
  restoreFocusRef: React.RefObject<HTMLElement | null>;
  localOverlay?: boolean;
  candidates: ReturnType<typeof deriveFollowedCandidates>;
  currentAccount?: Username;
  friends: ReturnType<typeof deriveFriendList>;
  loading: boolean;
  query: string;
  onAdd: (user: FollowedUserInput, profile?: FriendProfileSummary) => void;
  onClose: () => void;
  onQueryChange: (query: string) => void;
  onLookup: (username: Username) => Promise<BackgroundResponse<FriendProfileSummary>>;
  onOpenLinuxDoHome: () => void;
  onOpenScopeSettings: () => void;
  onRepairPageScript: () => void;
  onRemove: (username: Username) => void;
  onUpdateNote: (username: Username, note: string) => Promise<FriendNoteSaveResult>;
  onSync: () => void;
  status: string | null;
  tooltipPortalTarget?: Element | DocumentFragment;
}) {
  const statusAction = status ? repairActionForStatus(status, onRepairPageScript, onOpenLinuxDoHome) : null;
  const dialogRef = useModalKeyboardFocus({ onKeyboardClose: onClose, restoreFocusRef, initialFocusSelector: "input" });

  return (
    <OverlayPortal local={localOverlay}><div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="followed-title" onClick={(event) => event.stopPropagation()}>
        <OverlayScope>
        <div className="modal-head">
          <div>
            <p className="eyebrow">管理</p>
            <h2 id="followed-title">我的佬朋友</h2>
          </div>
          <button
            className="small-action"
            onClick={onSync}
            disabled={loading}
            title={currentAccount ? `获取 @${currentAccount} 的关注列表` : "需要先在 linux.do 登录"}
            type="button"
          >
            <RefreshCw className={loading ? "spin-icon" : undefined} size={13} aria-hidden="true" />
            获取我的关注列表
          </button>
          <button className="icon-button" onClick={onClose} type="button" aria-label="关闭">
            ×
          </button>
        </div>
        {status ? (
          <div className="modal-status" role="status">
            <span>{status}</span>
            {statusAction ? (
              <button className="status-action" type="button" onClick={statusAction.onClick}>
                {statusAction.label}
              </button>
            ) : null}
          </div>
        ) : !currentAccount ? (
          <div className="modal-status modal-status-warning" role="status">
            <span>需要先在浏览器里登录 linux.do，识别到用户名后才能获取我的关注列表。</span>
            <button className="status-action" type="button" onClick={onOpenLinuxDoHome}>
              打开 linux.do
            </button>
          </div>
        ) : null}

        <section className="modal-section">
          <div className="modal-section-head">
            <div>
              <h3>快速添加</h3>
            </div>
            <button className="small-action" type="button" onClick={onOpenScopeSettings}>
              更多设置
            </button>
          </div>
          <input
            className="modal-search-input"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="筛选已关注，或输入用户名"
            autoFocus
          />
          <FriendCandidateList
            candidates={candidates}
            friends={friends}
            loading={loading}
            mode="light"
            onAdd={onAdd}
            onLookup={onLookup}
            onRemove={onRemove}
            onUpdateNote={onUpdateNote}
            query={query}
            tooltipPortalTarget={tooltipPortalTarget}
          />
        </section>
        </OverlayScope>
      </section>
    </div></OverlayPortal>
  );
}


function sameScope(left: ActivityRefreshScope, right: ActivityRefreshScope) {
  if (left.kind !== right.kind) return false;
  return normalizedScopeUsers(left).join(",") === normalizedScopeUsers(right).join(",");
}

function normalizedScopeUsers(scope: ActivityRefreshScope) {
  return [...(scope.usernames ?? [])].map((username) => username.trim().replace(/^@/, "").toLowerCase()).sort();
}

function deriveProfileFreshness(friends: ReturnType<typeof deriveFriendList>): { label: string; refreshedAt?: string } {
  const timestamps = friends.flatMap(({ profile }) => (profile?.refreshedAt ? [profile.refreshedAt] : []));
  if (timestamps.length === 0) {
    return { label: friends.length ? "尚未刷新状态" : "暂无佬朋友" };
  }
  return {
    label: "状态",
    refreshedAt: timestamps.sort((left, right) => Date.parse(right) - Date.parse(left))[0]
  };
}

function deriveAutoRefreshCountdown(session: FriendStatusAutoRefreshSession, now: number, hasFriends: boolean): AutoRefreshCountdownSchedule | undefined {
  if (!session.enabled || !hasFriends) return undefined;
  const intervalMs = session.intervalMinutes * 60_000;
  const anchor = Date.parse(session.lastFinishedAt ?? session.enabledAt ?? "");
  const dueAt = Number.isFinite(anchor) ? anchor + intervalMs : now;
  return { dueAt, intervalMinutes: session.intervalMinutes };
}

function deriveAutoRefreshCountdownText(
  schedule: { dueAt: number; intervalMinutes: FriendStatusAutoRefreshIntervalMinutes },
  now: number
) {
  const remainingMs = Math.max(0, schedule.dueAt - now);
  const countdown = remainingMs <= 0 ? "即将刷新" : `下次刷新 ${formatCountdown(remainingMs)}`;
  return {
    label: countdown,
    title: `${countdown}，间隔 ${schedule.intervalMinutes} 分钟`
  };
}

function formatCountdown(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}

function formatLongCountdown(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}
