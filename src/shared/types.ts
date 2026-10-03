import type { TimedActivityRefreshSession } from "../storage/timedActivityRefreshSessionStorage";
import type { DredgeExpression } from "../domain/dredgeExpression";
export type { DredgeExpression } from "../domain/dredgeExpression";

export type Username = string;

export interface FollowedUser {
  username: Username;
  name?: string;
  avatarUrl?: string;
  source: "manual" | "sync" | "seed";
  followedAt: string;
  updatedAt: string;
}

export type FollowedUserInput = Pick<FollowedUser, "username" | "name" | "avatarUrl">;

export interface FriendUser {
  username: Username;
  note: string;
  groups: string[];
  pinned: boolean;
  activityKinds: ActivityRefreshKind[];
  upgradedAt: string;
  updatedAt: string;
}

export interface FriendProfileSummary {
  username: Username;
  name?: string;
  avatarUrl?: string;
  lastPostedAt?: string;
  lastSeenAt?: string;
  refreshedAt: string;
}

export interface AvatarCacheEntry {
  username: Username;
  sourceUrl: string;
  dataUrl: string;
  contentType: string;
  byteLength: number;
  updatedAt: string;
}

export type ActivityKind = "topic" | "reply" | "boost" | "reaction" | "like" | "summary";
export type ActivityRefreshKind = Exclude<ActivityKind, "summary">;
export type ActivityKindFilter = "all" | ActivityRefreshKind;
export type ActivityRefreshRequestKind = ActivityRefreshKind | "user_actions";
export type ActivitySource = "user_actions" | "boosts" | "reactions";
export type TimedActivityRefreshScopeMode = "rules" | "all";
export type RequestStatsFamily = "account" | "following" | "profile" | "activity" | "avatar" | "emoji";

export type UiSceneTab = "friends" | "feed" | "finds";

export interface FilterPopoverScene {
  open: boolean;
  query: string;
}

export interface UiSceneState {
  version: 1;
  tab: UiSceneTab;
  feedKindFilter: ActivityKindFilter;
  feedUserFilter: "all" | Username;
  addFriendModalOpen: boolean;
  addFriendQuery: string;
  activityKindPopover: FilterPopoverScene;
  feedUserPopover: FilterPopoverScene;
}

export interface ActivityItem {
  id: string;
  username: Username;
  kind: ActivityKind;
  title: string;
  url?: string;
  occurredAt?: string;
  excerpt?: string;
  source?: ActivitySource;
  actorUsername?: Username;
  actorName?: string;
  actorAvatarUrl?: string;
  targetUsername?: Username;
  targetName?: string;
  targetAvatarUrl?: string;
  topicId?: number;
  topicTitle?: string;
  postId?: number;
  postNumber?: number;
  replyToPostNumber?: number;
  categoryId?: number;
  reactionValue?: string;
  boostText?: string;
  displayText?: Partial<Record<"title" | "topicTitle" | "excerpt" | "boostText", string>>;
  truncated?: boolean;
  deleted?: boolean;
  hidden?: boolean;
  closed?: boolean;
  archived?: boolean;
  isNew?: boolean;
}

export interface FriendActivitySummary {
  username: Username;
  refreshedAt: string;
  coarseStatus?: "recently_active" | "active_this_week" | "quiet" | "unknown";
  lastPostAt?: string;
  items: ActivityItem[];
}

export interface ActivityRefreshScope {
  kind: ActivityKindFilter;
  usernames?: Username[];
}

export interface ActivityRefreshLedgerEntry {
  scopeKey: string;
  username: Username;
  kind: ActivityRefreshKind;
  refreshedAt: string;
  source: RefreshSource;
  itemCount: number;
}

export interface ActivityWatermarkEntry {
  scopeKey: string;
  username: Username;
  kind: ActivityRefreshKind;
  latestOccurredAt: string;
  updatedAt: string;
  source: RefreshSource;
}

export interface RequestStatsDayEntry {
  date: string;
  total: number;
  hours: Record<string, number>;
  byFamily: Partial<Record<RequestStatsFamily, number>>;
}

export interface RequestStatsState {
  total: number;
  byFamily: Partial<Record<RequestStatsFamily, number>>;
  days: Record<string, RequestStatsDayEntry>;
}

export type DredgeRuleMode = "allow" | "block";

export interface DredgeRuleCase {
  id: string;
  kind: ActivityRefreshKind;
  expression: DredgeExpression | null;
}

export interface DredgeRule {
  schemaVersion: 4;
  id: string;
  name: string;
  enabled: boolean;
  mode: DredgeRuleMode;
  usernames: "all" | Username[];
  cases: DredgeRuleCase[];
  createdAt: string;
  updatedAt: string;
}

export type LegacyDredgeRuleV3 = Omit<DredgeRule, "schemaVersion" | "cases"> & {
  schemaVersion: 3;
  kinds: ActivityRefreshKind[];
  expression: DredgeExpression | null;
};
export type LegacyDredgeRule = Omit<LegacyDredgeRuleV3, "schemaVersion" | "expression"> & { schemaVersion: 2; patterns: string[] };
export type DredgeRuleInput = Partial<Omit<DredgeRule, "schemaVersion">> & {
  schemaVersion?: 2 | 3 | 4;
  patterns?: string[];
  kinds?: ActivityRefreshKind[];
  expression?: DredgeExpression | null;
};

export interface LaoFindsItem {
  id: string;
  activityId: string;
  activity: ActivityItem;
  collectedAt: string;
  matchedRuleIds: string[];
  readAt?: string;
  archivedAt?: string;
}

export type SiteDataTaskTrigger = "manual" | "timed";
export type SiteDataTaskRetiredReason = "timed_disabled" | "user_cancelled";

interface BaseSiteDataTaskProgress {
  taskId: string;
  status: "running" | "success" | "error" | "cancelled";
  trigger?: SiteDataTaskTrigger;
  timedRunId?: string;
  retiredReason?: SiteDataTaskRetiredReason;
  completed: number;
  total: number;
  currentLabel?: string;
  requestStartedAt?: string;
  cancellationWarning?: string;
  phase?: "request" | "notifications";
  source?: RefreshSource;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  error?: string;
}

export type ActivityRefreshTaskProgress = BaseSiteDataTaskProgress & {
  taskType: "activity";
  scope: ActivityRefreshScope;
};

export type ProfileRefreshTaskProgress = BaseSiteDataTaskProgress & {
  taskType: "profiles";
  usernames: Username[];
};

export type SiteDataTaskProgress = ActivityRefreshTaskProgress | ProfileRefreshTaskProgress;

export interface RefreshSettings {
  allowAutoRefresh: boolean;
  allowInactiveTabFallback: boolean;
  openActivityLinksInPage: boolean;
  refreshIntervalMinutes: number;
  timedActivityRefreshEnabled: boolean;
  timedActivityRefreshScopeMode: TimedActivityRefreshScopeMode;
  timedActivityRefreshIntervalMinutes: number;
  requestStatsAutoSyncEnabled: boolean;
  laoFindsBrowserNotificationsEnabled: boolean;
  laoFindsManualNotificationsEnabled: boolean;
  laoFindsTelegramNotificationsEnabled: boolean;
  telegramBotToken?: string;
  telegramChatId?: string;
}

export interface ConfigExportSettings {
  openActivityLinksInPage: boolean;
  refreshIntervalMinutes: number;
  timedActivityRefreshScopeMode: TimedActivityRefreshScopeMode;
  timedActivityRefreshIntervalMinutes: number;
  laoFindsBrowserNotificationsEnabled: boolean;
  laoFindsManualNotificationsEnabled: boolean;
  laoFindsTelegramNotificationsEnabled: boolean;
  telegramBotToken?: string;
  telegramChatId?: string;
}

export interface CurrentAccount {
  username: Username;
  verifiedAt: string;
  source: "latest_header";
}

export interface AppState {
  followedUsers: Record<Username, FollowedUser>;
  friends: Record<Username, FriendUser>;
  friendProfiles: Record<Username, FriendProfileSummary>;
  activity: Record<Username, FriendActivitySummary>;
  activityRefreshLedger: Record<string, ActivityRefreshLedgerEntry>;
  activityWatermarks: Record<string, ActivityWatermarkEntry>;
  activityFeedWaterlineAt?: string;
  requestStats: RequestStatsState;
  dredgeRules: DredgeRule[];
  laoFindsStartedAt?: string;
  laoFindsItems: Record<string, LaoFindsItem>;
  avatarCache: Record<Username, AvatarCacheEntry>;
  settings: RefreshSettings;
  currentAccount?: CurrentAccount;
  lastSync?: RefreshResult;
}

export interface ConfigExportFile {
  schemaVersion: 3;
  source: "linuxdo-friends";
  exportedAt: string;
  friends: Record<Username, FriendUser>;
  dredgeRules: DredgeRule[];
  requestStats: RequestStatsState;
  settings: ConfigExportSettings;
}

export type CloudConfigStatusState = "unchecked" | "remote_config" | "missing" | "unauthorized" | "invalid_config" | "network_error";

export interface CloudConfigStatus {
  state: CloudConfigStatusState;
  checkedAt?: string;
  exportedAt?: string;
  friendCount?: number;
  requestStatsTotal?: number;
  message?: string;
}

export interface CloudAuthExchangeResult {
  app: "linuxdo-friends";
  linuxDoId: string;
  tokenType: "Bearer";
  tokenKind: "jwt";
  token: string;
}

export interface CloudAuthState extends CloudAuthExchangeResult {
  boundAt: string;
  lastStatus?: CloudConfigStatus;
  lastBackupAt?: string;
  lastRestoreAt?: string;
  lastConfigDigest?: string;
  lastConfigSyncedAt?: string;
  lastRequestStatsSyncedAt?: string;
  lastRequestStatsTotal?: number;
  lastRequestStatsAutoSyncError?: CloudConfigStatus;
}

export type CloudBindingPublicState =
  | { bound: false; lastStatus?: CloudConfigStatus }
  | {
      bound: true;
      app: "linuxdo-friends";
      linuxDoId: string;
      tokenType: "Bearer";
      tokenKind: "jwt";
      boundAt: string;
      lastStatus?: CloudConfigStatus;
      lastBackupAt?: string;
      lastRestoreAt?: string;
      lastConfigDigest?: string;
      lastConfigSyncedAt?: string;
      lastRequestStatsSyncedAt?: string;
      lastRequestStatsTotal?: number;
      lastRequestStatsAutoSyncError?: CloudConfigStatus;
    };

export type CloudArchiveLocalState = "unbound" | "different" | "same";

export interface CloudArchiveLocalStateResult {
  binding: CloudBindingPublicState;
  archiveState: CloudArchiveLocalState;
  syncedAt?: string;
}

export interface CloudConfigStatusResult {
  binding: CloudBindingPublicState;
  status: CloudConfigStatus;
  message: string;
}

export interface CloudConfigBindResult {
  binding: CloudBindingPublicState;
  status?: CloudConfigStatus;
  message: string;
  authWindowId?: number;
}

export interface CloudConfigBackupResult {
  binding: CloudBindingPublicState;
  status: CloudConfigStatus;
  archiveState: CloudArchiveLocalState;
  message: string;
}

export interface CloudConfigRestoreResult {
  binding: CloudBindingPublicState;
  status: CloudConfigStatus;
  archiveState: CloudArchiveLocalState;
  message: string;
  state: AppState;
}

export interface CloudConfigClearBindingResult {
  binding: CloudBindingPublicState;
  message: string;
}

export type CloudConfigOperationResult =
  | CloudConfigStatusResult
  | CloudArchiveLocalStateResult
  | CloudConfigBindResult
  | CloudConfigBackupResult
  | CloudConfigRestoreResult
  | CloudConfigClearBindingResult;

export interface CloudConfigViewState {
  binding: CloudBindingPublicState;
  status?: CloudConfigStatus;
  message: string;
  authWindowId?: number;
}

export type PageScriptHeartbeatStatus = "ready" | "challenge" | "unavailable";

export interface PageScriptHeartbeat {
  tabId: number;
  windowId?: number;
  url: string;
  title?: string;
  status: PageScriptHeartbeatStatus;
  hasLauncher: boolean;
  updatedAt: string;
}

export interface PageScriptStatusSnapshot {
  status: "connected" | "challenge" | "stale" | "missing";
  connectedCount: number;
  staleCount: number;
  heartbeats: PageScriptHeartbeat[];
  selectedTabId?: number;
  updatedAt: string;
}

export type ContentScriptHeartbeatMessage = {
  type: "linuxdoFriends.pageHeartbeat";
  url: string;
  title?: string;
  status: PageScriptHeartbeatStatus;
  hasLauncher: boolean;
};

export interface PageRepairResult {
  message: string;
  tabId?: number;
  openedNewTab?: boolean;
}

export type UpdateCheckStatus = "idle" | "checking" | "permission-required" | "up-to-date" | "update-available" | "no-release" | "error";

export interface UpdateCheckState {
  installedVersion: string;
  latestReleaseUrl: string;
  status: UpdateCheckStatus;
  latestVersion?: string;
  checkedAt?: string;
  error?: string;
  source?: "github_release";
}

export type RefreshFailureReason =
  | "unavailable"
  | "blocked"
  | "rate_limited"
  | "challenge"
  | "network_error"
  | "cancelled"
  | "timeout"
  | "invalid_response";

export type RefreshResult =
  | { ok: true; source: RefreshSource; message: string; refreshedAt: string }
  | RefreshFailureResult;

export interface RefreshFailureResult {
  ok: false;
  source: RefreshSource;
  reason: RefreshFailureReason;
  message: string;
  refreshedAt: string;
}

export type RefreshSource = "direct_fetch" | "existing_tab" | "manual";

export type DredgeRunOutcome = "success" | "failure" | "busy" | "cancel";
export interface BeginDredgeRunResult {
  runId?: string;
  startedAt?: string;
  scopes: ActivityRefreshScope[];
  state: AppState;
  session: TimedActivityRefreshSession;
}
export interface StopActivityRefreshResult {
  state: AppState;
  session: TimedActivityRefreshSession;
  progress: SiteDataTaskProgress | null;
  stopped: boolean;
  message: string;
}
export type TimedActivitySessionCommand =
  | { type: "timedActivitySession"; operation: "read" }
  | { type: "timedActivitySession"; operation: "register" | "unregister" | "claim"; surfaceId: string }
  | { type: "timedActivitySession"; operation: "patch"; patch: { pendingDue?: boolean; nextDueAt?: string } };

export type BackgroundCommand =
  | TimedActivitySessionCommand
  | { type: "beginDredgeRun"; surfaceId: string; trigger: SiteDataTaskTrigger }
  | { type: "stopActivityRefresh"; runId?: string; taskId?: string }
  | { type: "finishDredgeRun"; runId: string; outcome: DredgeRunOutcome; message?: string; reason?: TimedActivityRefreshSession["pausedReason"] }
  | { type: "setDredgeRuleEnabled"; id: string; enabled: boolean }
  | { type: "getState" }
  | { type: "identifyCurrentAccount" }
  | { type: "seedFollowedUser"; user: FollowedUserInput }
  | { type: "lookupFriendProfile"; username: Username }
  | { type: "addFriendFromKnownUser"; user: FollowedUserInput; profile?: FriendProfileSummary }
  | { type: "addFriendByProfile"; username: Username }
  | { type: "removeFriend"; username: Username }
  | { type: "updateFriend"; username: Username; patch: Partial<Pick<FriendUser, "note" | "groups" | "pinned" | "activityKinds">> }
  | { type: "syncFollowedUsers" }
  | { type: "refreshFriendProfiles"; usernames?: Username[] }
  | { type: "refreshFriendActivity"; usernames?: Username[]; scope?: ActivityRefreshScope; trigger?: SiteDataTaskTrigger; timedRunId?: string }
  | { type: "upsertDredgeRule"; rule: DredgeRuleInput }
  | { type: "removeDredgeRule"; id: string }
  | { type: "resetLaoFindsStartedAt" }
  | { type: "completeRuleDerivedLaoFindsDredge"; runId?: string; startedAt: string; scopes: ActivityRefreshScope[]; trigger: SiteDataTaskTrigger }
  | { type: "markLaoFindsItemRead"; id: string; read: boolean }
  | { type: "archiveLaoFindsItem"; id: string; archived: boolean }
  | { type: "deleteLaoFindsItem"; id: string }
  | { type: "clearLaoFindsItems" }
  | { type: "cacheAvatars"; usernames?: Username[] }
  | { type: "getSiteDataProgress" }
  | { type: "getPageScriptStatus" }
  | { type: "getEmojiCatalog" }
  | { type: "getCachedEmojiImage"; name: string; url?: string }
  | { type: "getEmojiImageProgress" }
  | { type: "prioritizeEmojiImages"; urls: string[] }
  | { type: "startEmojiImageCache" }
  | { type: "retryEmojiImageCache" }
  | { type: "pauseEmojiImageCache" }
  | { type: "clearEmojiImageCache" }
  | { type: "refreshEmojiCatalog"; force?: boolean }
  | { type: "getUpdateCheck" }
  | { type: "checkForUpdates"; force?: boolean }
  | { type: "getCloudArchiveLocalState" }
  | { type: "getCloudConfigStatus" }
  | { type: "bindCloudSave" }
  | { type: "cloudSaveExchangeCode"; code: string }
  | { type: "backupCloudConfig" }
  | { type: "restoreCloudConfig" }
  | { type: "clearCloudBinding" }
  | { type: "repairLinuxDoPageScript"; tabId?: number }
  | { type: "activateLinuxDoPageTab"; tabId: number }
  | { type: "openSidePanel" }
  | { type: "openOptionsPage"; hash?: string }
  | { type: "openLinuxDoHome" }
  | { type: "openActivityLink"; url: string }
  | { type: "updateSettings"; settings: Partial<RefreshSettings> }
  | { type: "exportConfig" }
  | { type: "importConfig"; json: string }
  | { type: "clearCache" }
  | { type: "resetExtension" }
  | { type: "testTelegramNotification"; credentials: { kind: "saved" } | { kind: "draft"; botToken: string; chatId: string } }
  | { type: "sessionStorageGet"; keys: string | string[] | null }
  | { type: "sessionStorageSet"; values: Record<string, unknown> }
  | { type: "sessionStorageRemove"; keys: string | string[] };

export interface SessionStorageChangeMessage {
  type: "sessionStorageChanged";
  changes: Record<string, chrome.storage.StorageChange>;
}

export type BackgroundResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; reason?: RefreshFailureReason | "unknown_command" };

export interface VisibleFriend {
  username: Username;
  note: string;
  groups: string[];
  pinned: boolean;
  activityKinds: ActivityRefreshKind[];
  profile?: FriendProfileSummary;
  activity?: FriendActivitySummary;
}

export type ContentScriptEmojiImageCommand =
  | { type: "linuxdoFriends.extractEmojiImage"; url: string; requestId: string }
  | { type: "linuxdoFriends.cancelEmojiImage"; requestId: string };

export type ContentScriptCommand =
  | ContentScriptEmojiImageCommand
  | { type: "linuxdoFriends.getPageStatus" }
  | { type: "linuxdoFriends.extractEmojis" }
  | { type: "linuxdoFriends.extractCurrentAccount" }
  | { type: "linuxdoFriends.extractFollowing" }
  | { type: "linuxdoFriends.extractProfile"; username: Username }
  | {
      type: "linuxdoFriends.extractActivity";
      username: Username;
      requestId?: string;
      kind?: ActivityKindFilter | "user_actions";
      step?: { kind: ActivityRefreshRequestKind; path: string };
    }
  | { type: "linuxdoFriends.cancelActivityRequest"; requestId: string }
  | { type: "linuxdoFriends.extractAvatar"; username: Username; avatarUrl: string; requestId?: string }
  | { type: "linuxdoFriends.cancelAvatarRequest"; requestId: string }
  | { type: "linuxdoFriends.navigateInPage"; url: string };

export interface ContentScriptRequestStats {
  requestCount?: number;
  requestAttemptedAts?: string[];
}

export type ContentScriptFailureResponse = { ok: false; reason: RefreshFailureReason | "unavailable"; error: string } & ContentScriptRequestStats;

export type ContentScriptCurrentAccountResponse =
  | ({ ok: true; username: Username } & ContentScriptRequestStats)
  | ContentScriptFailureResponse;

export type ContentScriptFollowingResponse =
  | ({ ok: true; username: Username; users: FollowedUserInput[] } & ContentScriptRequestStats)
  | ContentScriptFailureResponse;

export type ContentScriptActivityResponse = (
  | ({ ok: true; activity: FriendActivitySummary } & ContentScriptRequestStats)
  | ContentScriptFailureResponse
) & { requestId?: string; cancellationSupported?: boolean };

export interface ContentScriptActivityCancelResponse {
  ok: true;
  requestId: string;
  cancelled: boolean;
  cancellationSupported?: boolean;
}

export type ContentScriptProfileResponse =
  | ({ ok: true; profile: FriendProfileSummary } & ContentScriptRequestStats)
  | ContentScriptFailureResponse;

export type ContentScriptAvatarResponse =
  | ({ ok: true; username: Username; sourceUrl: string; dataUrl: string; contentType: string; byteLength: number; requestId?: string } & ContentScriptRequestStats)
  | (ContentScriptFailureResponse & { requestId?: string; retryAfterMs?: number; cancellationSupported?: boolean });

export interface ContentScriptAvatarCancelResponse {
  ok: true;
  requestId: string;
  cancelled: boolean;
  cancellationSupported?: boolean;
}

export type ContentScriptNavigationResponse =
  | { ok: true; url: string }
  | ContentScriptFailureResponse;

export type ContentScriptEmojiResponse =
  | ({ ok: true; catalog: unknown } & ContentScriptRequestStats)
  | (ContentScriptFailureResponse & { retryAfterMs?: number });

export type ContentScriptEmojiImageResponse =
  | ({ ok: true; requestId: string; url: string; dataUrl: string; contentType: string; byteLength: number } & ContentScriptRequestStats)
  | (ContentScriptFailureResponse & { requestId: string; retryAfterMs?: number });

export interface ContentScriptEmojiImageCancelResponse {
  ok: true;
  requestId: string;
  cancelled: boolean;
}

export interface ContentScriptPageStatusResponse {
  ok: true;
  page: Omit<ContentScriptHeartbeatMessage, "type">;
}

export type ContentScriptResponse =
  | ContentScriptAvatarCancelResponse
  | ContentScriptActivityCancelResponse
  | ContentScriptPageStatusResponse
  | ContentScriptEmojiImageResponse
  | ContentScriptEmojiImageCancelResponse
  | ContentScriptEmojiResponse
  | ContentScriptCurrentAccountResponse
  | ContentScriptFollowingResponse
  | ContentScriptActivityResponse
  | ContentScriptProfileResponse
  | ContentScriptAvatarResponse
  | ContentScriptNavigationResponse;
