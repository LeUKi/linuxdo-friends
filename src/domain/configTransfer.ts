import { defaultAppState } from "./defaultState";
import { normalizeActivityKinds, normalizeFriendUser, normalizeUsername } from "./friends";
import { normalizeDredgeRules } from "./laoFinds";
import { normalizeRequestStats } from "./requestStats";
import { sha256Base64url } from "../shared/crypto";
import { isValidRefreshIntervalMinutes, isValidTimedActivityRefreshIntervalMinutes } from "../shared/settingsLimits";
import { nowIso } from "../shared/time";
import type { AppState, ConfigExportFile, ConfigExportSettings, FriendUser, DredgeRule, RefreshSettings } from "../shared/types";

export const CONFIG_EXPORT_SCHEMA_VERSION = 3;
export const CONFIG_EXPORT_SOURCE = "linuxdo-friends";
export type ConfigExportSchemaVersion = typeof CONFIG_EXPORT_SCHEMA_VERSION;

export interface ConfigImportResult {
  state: AppState;
}

export function createConfigExport(state: AppState, exportedAt: string = nowIso()): ConfigExportFile {
  return {
    schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
    source: CONFIG_EXPORT_SOURCE,
    exportedAt,
    friends: normalizeFriendsRecord(state.friends),
    dredgeRules: normalizeDredgeRules(state.dredgeRules),
    requestStats: normalizeRequestStats(state.requestStats),
    settings: normalizeExportSettings(state.settings)
  };
}

export async function createConfigFingerprint(state: AppState): Promise<string> {
  const file = createConfigExport(state, "1970-01-01T00:00:00.000Z");
  const payload = {
    schemaVersion: file.schemaVersion,
    source: file.source,
    friends: file.friends,
    dredgeRules: file.dredgeRules,
    settings: file.settings
  };
  return sha256Base64url(stableStringify(payload));
}

export function parseConfigImportJson(text: string): ConfigExportFile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("配置文件不是有效的 JSON。");
  }
  return normalizeConfigFile(json);
}

export function applyConfigImport(file: ConfigExportFile, importedAt: string = nowIso(), localState: AppState = defaultAppState): ConfigImportResult {
  const friends = normalizeFriendsRecord(file.friends);
  const dredgeRules = normalizeDredgeRules(file.dredgeRules);
  return {
    state: {
      ...defaultAppState,
      friends,
      dredgeRules,
      laoFindsStartedAt: localState.laoFindsStartedAt,
      requestStats: normalizeRequestStats(file.requestStats),
      settings: normalizeImportedSettings(file.settings),
      lastSync: {
        ok: true,
        source: "manual",
        message: `已导入 ${Object.keys(friends).length} 位佬朋友配置。`,
        refreshedAt: importedAt
      }
    }
  };
}

function normalizeConfigFile(value: unknown): ConfigExportFile {
  if (!isRecord(value)) throw new Error("配置文件结构不正确。");
  switch (value.schemaVersion) {
    case 1:
    case 2:
    case CONFIG_EXPORT_SCHEMA_VERSION:
      return normalizeSupportedConfigFile(value);
    default:
      throw new Error("配置文件版本不支持。");
  }
}

function normalizeSupportedConfigFile(value: Record<string, unknown>): ConfigExportFile {
  if (value.source !== CONFIG_EXPORT_SOURCE) throw new Error("配置文件来源不正确。");
  if (typeof value.exportedAt !== "string" || !value.exportedAt.trim()) throw new Error("配置文件缺少导出时间。");
  if (!isRecord(value.friends)) throw new Error("配置文件缺少佬朋友配置。");
  if (!isRecord(value.settings)) throw new Error("配置文件缺少设置。");
  return {
    schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
    source: CONFIG_EXPORT_SOURCE,
    exportedAt: value.exportedAt,
    friends: normalizeFriendsRecord(value.friends),
    dredgeRules: normalizeDredgeRules(value.dredgeRules),
    requestStats: normalizeRequestStats(value.requestStats),
    settings: normalizeExportSettings(normalizeImportedSettings(value.settings))
  };
}

function normalizeFriendsRecord(value: Record<string, unknown>): Record<string, FriendUser> {
  const friends: Record<string, FriendUser> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!isRecord(item)) throw new Error("佬朋友配置格式不正确。");
    const username = normalizeUsername(typeof item.username === "string" ? item.username : key);
    if (!username) throw new Error("佬朋友配置包含无效用户名。");
    friends[username] = {
      ...normalizeFriendUser({
        username,
        note: typeof item.note === "string" ? item.note : "",
        groups: normalizeGroups(item.groups),
        pinned: item.pinned === true,
        activityKinds: normalizeActivityKinds(item.activityKinds),
        upgradedAt: normalizeTimestamp(item.upgradedAt),
        updatedAt: normalizeTimestamp(item.updatedAt)
      }),
      upgradedAt: normalizeTimestamp(item.upgradedAt),
      updatedAt: normalizeTimestamp(item.updatedAt)
    };
  }
  return friends;
}

function normalizeGroups(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error("佬朋友分组格式不正确。");
  }
  return [...new Set(value.map((item) => item.trim()).filter(Boolean))];
}

function normalizeExportSettings(value: Partial<RefreshSettings> | Record<string, unknown>): ConfigExportSettings {
  const refreshIntervalMinutes = isValidRefreshIntervalMinutes(value.refreshIntervalMinutes)
    ? value.refreshIntervalMinutes
    : defaultAppState.settings.refreshIntervalMinutes;
  const timedActivityRefreshIntervalMinutes =
    isValidTimedActivityRefreshIntervalMinutes(value.timedActivityRefreshIntervalMinutes)
      ? value.timedActivityRefreshIntervalMinutes
      : defaultAppState.settings.timedActivityRefreshIntervalMinutes;
  return {
    openActivityLinksInPage:
      typeof value.openActivityLinksInPage === "boolean" ? value.openActivityLinksInPage : defaultAppState.settings.openActivityLinksInPage,
    refreshIntervalMinutes,
    timedActivityRefreshScopeMode:
      value.timedActivityRefreshScopeMode === "all" || value.timedActivityRefreshScopeMode === "rules"
        ? value.timedActivityRefreshScopeMode
        : defaultAppState.settings.timedActivityRefreshScopeMode,
    timedActivityRefreshIntervalMinutes,
    laoFindsBrowserNotificationsEnabled:
      typeof value.laoFindsBrowserNotificationsEnabled === "boolean"
        ? value.laoFindsBrowserNotificationsEnabled
        : defaultAppState.settings.laoFindsBrowserNotificationsEnabled,
    laoFindsManualNotificationsEnabled:
      typeof value.laoFindsManualNotificationsEnabled === "boolean"
        ? value.laoFindsManualNotificationsEnabled
        : defaultAppState.settings.laoFindsManualNotificationsEnabled,
    laoFindsTelegramNotificationsEnabled:
      typeof value.laoFindsTelegramNotificationsEnabled === "boolean"
        ? value.laoFindsTelegramNotificationsEnabled
        : defaultAppState.settings.laoFindsTelegramNotificationsEnabled,
    // Telegram credentials are intentionally migratable settings: they are exported,
    // cloud-archived, and included in the config fingerprint so user-owned backup
    // restores keep the notification channel complete. Do not add other secret-like
    // values to ConfigExportSettings without reviewing that same boundary.
    telegramBotToken: typeof value.telegramBotToken === "string" && value.telegramBotToken ? value.telegramBotToken : undefined,
    telegramChatId: typeof value.telegramChatId === "string" && value.telegramChatId ? value.telegramChatId : undefined
  };
}

function normalizeImportedSettings(value: Partial<RefreshSettings> | Record<string, unknown>): RefreshSettings {
  if (
    !isValidRefreshIntervalMinutes(value.refreshIntervalMinutes)
  ) {
    throw new Error("配置文件的刷新间隔不正确。");
  }
  if (value.allowAutoRefresh !== undefined && typeof value.allowAutoRefresh !== "boolean") {
    throw new Error("配置文件的自动刷新设置不正确。");
  }
  if (value.allowInactiveTabFallback !== undefined && typeof value.allowInactiveTabFallback !== "boolean") {
    throw new Error("配置文件的后台标签页设置不正确。");
  }
  if (value.openActivityLinksInPage !== undefined && typeof value.openActivityLinksInPage !== "boolean") {
    throw new Error("配置文件的动态跳转设置不正确。");
  }
  if (value.timedActivityRefreshEnabled !== undefined && typeof value.timedActivityRefreshEnabled !== "boolean") {
    throw new Error("配置文件的定时刷新开关不正确。");
  }
  if (
    value.timedActivityRefreshScopeMode !== undefined &&
    value.timedActivityRefreshScopeMode !== "rules" &&
    value.timedActivityRefreshScopeMode !== "all"
  ) {
    throw new Error("配置文件的定时刷新范围不正确。");
  }
  if (
    value.timedActivityRefreshIntervalMinutes !== undefined &&
    !isValidTimedActivityRefreshIntervalMinutes(value.timedActivityRefreshIntervalMinutes)
  ) {
    throw new Error("配置文件的定时刷新间隔不正确。");
  }
  if (value.requestStatsAutoSyncEnabled !== undefined && typeof value.requestStatsAutoSyncEnabled !== "boolean") {
    throw new Error("配置文件的请求统计自动同步设置不正确。");
  }
  if (value.laoFindsBrowserNotificationsEnabled !== undefined && typeof value.laoFindsBrowserNotificationsEnabled !== "boolean") {
    throw new Error("配置文件的佬有料浏览器通知设置不正确。");
  }
  if (value.laoFindsManualNotificationsEnabled !== undefined && typeof value.laoFindsManualNotificationsEnabled !== "boolean") {
    throw new Error("配置文件的手动打捞通知设置不正确。");
  }
  if (value.laoFindsTelegramNotificationsEnabled !== undefined && typeof value.laoFindsTelegramNotificationsEnabled !== "boolean") {
    throw new Error("配置文件的 Telegram 通知总开关设置不正确。");
  }
  const exportSettings = normalizeExportSettings(value);
  return {
    ...defaultAppState.settings,
    ...exportSettings,
    timedActivityRefreshEnabled: false,
    requestStatsAutoSyncEnabled: false,
    allowAutoRefresh: false,
    allowInactiveTabFallback: false
  };
}

function normalizeTimestamp(value: unknown): string {
  return typeof value === "string" && value.trim() ? value : nowIso();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (!isRecord(value)) return JSON.stringify(value);
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(",")}}`;
}
