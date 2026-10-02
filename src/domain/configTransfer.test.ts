import { describe, expect, it } from "vitest";
import type { AppState, DredgeRule, LegacyDredgeRule } from "../shared/types";
import { normalizeDredgeRule } from "./laoFinds";
import { defaultAppState } from "./defaultState";
import { createConfigExport, createConfigFingerprint, parseConfigImportJson, applyConfigImport } from "./configTransfer";

describe("config transfer", () => {
  it.each([10 / 60, 59 / 60, 1, 20, 720])("round-trips dredge interval %s minutes without changing the config format", (interval) => {
    const source = { ...defaultAppState, settings: { ...defaultAppState.settings, timedActivityRefreshIntervalMinutes: interval } };
    const exported = createConfigExport(source);
    expect(exported.schemaVersion).toBe(3);
    const imported = parseConfigImportJson(JSON.stringify(exported));
    expect(imported.settings.timedActivityRefreshIntervalMinutes).toBe(interval);
  });

  it("exports only migratable config", () => {
    const file = createConfigExport(
      {
        ...defaultAppState,
        followedUsers: {
          neo: { username: "neo", source: "sync", followedAt: "2026-06-28T00:00:00.000Z", updatedAt: "2026-06-28T00:00:00.000Z" }
        },
        friends: {
          neo: {
            username: "neo",
            note: "NAS",
            groups: ["ops"],
            pinned: true,
            activityKinds: ["topic", "reaction"],
            upgradedAt: "2026-06-28T00:00:00.000Z",
            updatedAt: "2026-06-28T00:00:00.000Z"
          }
        },
        dredgeRules: [
          currentRule({
            id: "rule-ai",
            name: "AI",
            enabled: true,
            mode: "allow",
            usernames: "all",
            kinds: ["topic"],
            patterns: ["AI"]
          })
        ],
        laoFindsStartedAt: "2026-06-28T00:00:00.000Z",
        laoFindsItems: {
          item1: {
            id: "item1",
            activityId: "activity1",
            activity: { id: "activity1", username: "neo", kind: "topic", title: "AI" },
            collectedAt: "2026-06-28T00:00:00.000Z",
            matchedRuleIds: ["rule-ai"]
          }
        },
        requestStats: {
          total: 6,
          byFamily: { activity: 4, profile: 2 },
          days: {
            "2026-07-02": {
              date: "2026-07-02",
              total: 6,
              hours: { "09": 4, "10": 2 },
              byFamily: { activity: 4, profile: 2 }
            }
          }
        },
        activity: { neo: { username: "neo", refreshedAt: "2026-06-28T00:00:00.000Z", items: [] } },
        currentAccount: { username: "lafish", verifiedAt: "2026-06-28T00:00:00.000Z", source: "latest_header" },
        settings: {
          ...defaultAppState.settings,
          openActivityLinksInPage: false,
          timedActivityRefreshEnabled: true,
          timedActivityRefreshScopeMode: "all",
          timedActivityRefreshIntervalMinutes: 240,
          requestStatsAutoSyncEnabled: true,
          laoFindsTelegramNotificationsEnabled: true
        }
      },
      "2026-06-28T00:00:00.000Z"
    );

    expect(file).toEqual({
      schemaVersion: 3,
      source: "linuxdo-friends",
      exportedAt: "2026-06-28T00:00:00.000Z",
      friends: {
        neo: {
          username: "neo",
          note: "NAS",
          groups: ["ops"],
          pinned: true,
          activityKinds: ["topic", "reaction"],
          upgradedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      dredgeRules: [
        currentRule({
          id: "rule-ai",
          name: "AI",
          enabled: true,
          mode: "allow",
          usernames: "all",
          kinds: ["topic"],
          patterns: ["AI"]
        })
      ],
      requestStats: {
        total: 6,
        byFamily: { activity: 4, profile: 2 },
        days: {
          "2026-07-02": {
            date: "2026-07-02",
            total: 6,
            hours: { "09": 4, "10": 2 },
            byFamily: { activity: 4, profile: 2 }
          }
        }
      },
      settings: {
        openActivityLinksInPage: false,
        refreshIntervalMinutes: 120,
        timedActivityRefreshScopeMode: "all",
        timedActivityRefreshIntervalMinutes: 240,
        laoFindsBrowserNotificationsEnabled: true,
        laoFindsManualNotificationsEnabled: false,
        laoFindsTelegramNotificationsEnabled: true,
        telegramBotToken: undefined,
        telegramChatId: undefined
      }
    });
    expect(file).not.toHaveProperty("currentAccount");
    expect(file).not.toHaveProperty("followedUsers");
    expect(file).not.toHaveProperty("activity");
    expect(file).not.toHaveProperty("laoFindsStartedAt");
    expect(file).not.toHaveProperty("laoFindsItems");
    expect(file.settings).not.toHaveProperty("timedActivityRefreshEnabled");
    expect(file.settings).not.toHaveProperty("requestStatsAutoSyncEnabled");
    expect(JSON.stringify(file)).not.toContain("token");
    expect(JSON.stringify(file)).not.toContain("linux_do_id");
    expect(JSON.stringify(file)).not.toContain("linuxdoFriendsCloudAuth");
  });

  it("preserves explicit all-except-like scopes through export and import normalization", () => {
    const state: AppState = {
      ...defaultAppState,
      friends: {
        neo: {
          username: "neo",
          note: "",
          groups: [],
          pinned: false,
          activityKinds: ["topic", "reply", "boost", "reaction"],
          upgradedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      dredgeRules: [
        currentRule({
          id: "rule-no-like",
          kinds: ["topic", "reply", "boost", "reaction"]
        })
      ]
    };

    const exported = createConfigExport(state);
    const parsed = parseConfigImportJson(JSON.stringify(exported));

    expect(exported.friends.neo.activityKinds).toEqual(["topic", "reply", "boost", "reaction"]);
    expect(caseKinds(exported.dredgeRules[0])).toEqual(["topic", "reply", "boost", "reaction"]);
    expect(parsed.friends.neo.activityKinds).toEqual(["topic", "reply", "boost", "reaction"]);
    expect(caseKinds(parsed.dredgeRules[0])).toEqual(["topic", "reply", "boost", "reaction"]);
  });

  it("normalizes valid import files", () => {
    const file = parseConfigImportJson(
      JSON.stringify({
        schemaVersion: 1,
        source: "linuxdo-friends",
        exportedAt: "2026-06-28T00:00:00.000Z",
        friends: {
          Neo: {
            username: "@Neo",
            note: "NAS",
            groups: ["ops", "ops", ""],
            pinned: true,
            activityKinds: ["reaction", "bad", "reply", "reply"],
            upgradedAt: "2026-06-28T00:00:00.000Z",
            updatedAt: "2026-06-28T00:00:00.000Z"
          }
        },
        dredgeRules: [
          {
            schemaVersion: 2,
            id: "rule-1",
            name: " AI ",
            enabled: true,
            mode: "allow",
            usernames: ["@Neo", "neo"],
            kinds: ["reply", "bad", "topic"],
            patterns: [" AI  工具 "],
            createdAt: "2026-06-28T00:00:00.000Z",
            updatedAt: "2026-06-28T00:00:00.000Z"
          }
        ],
        laoFindsStartedAt: "2026-06-28T00:00:00.000Z",
        settings: {
          refreshIntervalMinutes: 60,
          allowAutoRefresh: true,
          allowInactiveTabFallback: true,
          openActivityLinksInPage: true,
          timedActivityRefreshEnabled: true,
          timedActivityRefreshScopeMode: "all",
          timedActivityRefreshIntervalMinutes: 5,
          requestStatsAutoSyncEnabled: true,
          laoFindsBrowserNotificationsEnabled: false,
          laoFindsManualNotificationsEnabled: true,
          laoFindsTelegramNotificationsEnabled: true
        },
        requestStats: {
          total: 9,
          byFamily: { activity: 5, profile: 4, bad: 99 },
          days: {
            "2026-07-02": {
              date: "2026-07-02",
              total: 5,
              hours: { "00": 2, "09": 3, "25": 1 },
              byFamily: { activity: 5 }
            }
          }
        }
      })
    );

    expect(file.friends.neo).toMatchObject({ username: "neo", groups: ["ops"], pinned: true, activityKinds: ["reply", "reaction"] });
    expect(file.dredgeRules[0]).toMatchObject({ schemaVersion: 4, id: "rule-1", name: "AI", mode: "allow", usernames: ["neo"] });
    expect(caseKinds(file.dredgeRules[0])).toEqual(["topic", "reply"]);
    expect(file.dredgeRules[0].cases.map((ruleCase) => ruleCase.expression)).toEqual(currentRule({ kinds: ["topic", "reply"], patterns: ["AI  工具"] }).cases.map((ruleCase) => ruleCase.expression));
    expect(file).not.toHaveProperty("laoFindsStartedAt");
    expect(file.settings).toEqual({
      openActivityLinksInPage: true,
      refreshIntervalMinutes: 60,
      timedActivityRefreshScopeMode: "all",
      timedActivityRefreshIntervalMinutes: 5,
      laoFindsBrowserNotificationsEnabled: false,
      laoFindsManualNotificationsEnabled: true,
      laoFindsTelegramNotificationsEnabled: true
    });
    expect(file.settings).not.toHaveProperty("timedActivityRefreshEnabled");
    expect(file.settings).not.toHaveProperty("requestStatsAutoSyncEnabled");
    expect(file.requestStats).toEqual({
      total: 9,
      byFamily: { activity: 5, profile: 4 },
      days: {
        "2026-07-02": {
          date: "2026-07-02",
          total: 5,
          hours: { "00": 2, "09": 3 },
          byFamily: { activity: 5 }
        }
      }
    });
  });

  it("rejects unsupported or malformed imported rules instead of discarding them", () => {
    const file = createConfigExport(defaultAppState);
    for (const invalid of [
      { id: "legacy", keywords: ["AI"] },
      { schemaVersion: 2, mode: "allow", patterns: ["["] },
      { ...currentRule(), expression: { type: "unknown" } }
    ]) {
      expect(() => parseConfigImportJson(JSON.stringify({ ...file, dredgeRules: [currentRule(), invalid] }))).toThrow("打捞规则");
    }
  });

  it("defaults legacy imported friends to all activity kinds and preserves explicit empty scope", () => {
    const file = parseConfigImportJson(
      JSON.stringify({
        schemaVersion: 1,
        source: "linuxdo-friends",
        exportedAt: "2026-06-28T00:00:00.000Z",
        friends: {
          legacy: {
            username: "legacy",
            groups: [],
            upgradedAt: "2026-06-28T00:00:00.000Z",
            updatedAt: "2026-06-28T00:00:00.000Z"
          },
          quiet: {
            username: "quiet",
            groups: [],
            activityKinds: [],
            upgradedAt: "2026-06-28T00:00:00.000Z",
            updatedAt: "2026-06-28T00:00:00.000Z"
          }
        },
        dredgeRules: [],
        settings: { refreshIntervalMinutes: 60 }
      })
    );

    expect(file.friends.legacy.activityKinds).toEqual(["topic", "reply", "boost", "reaction", "like"]);
    expect(file.friends.quiet.activityKinds).toEqual([]);
    expect(file.settings.openActivityLinksInPage).toBe(true);
    expect(file.settings.timedActivityRefreshScopeMode).toBe("rules");
    expect(file.settings.timedActivityRefreshIntervalMinutes).toBe(20);
    expect(file.settings.laoFindsBrowserNotificationsEnabled).toBe(true);
    expect(file.settings.laoFindsManualNotificationsEnabled).toBe(false);
    expect(file.settings.laoFindsTelegramNotificationsEnabled).toBe(false);
    expect(file.settings).not.toHaveProperty("timedActivityRefreshEnabled");
    expect(file.settings).not.toHaveProperty("requestStatsAutoSyncEnabled");
    expect(file.requestStats).toEqual({ total: 0, byFamily: {}, days: {} });
  });

  it("rejects invalid import files", () => {
    expect(() => parseConfigImportJson("{")).toThrow("配置文件不是有效的 JSON。");
    expect(() => parseConfigImportJson(JSON.stringify({ schemaVersion: 99, source: "linuxdo-friends" }))).toThrow("配置文件版本不支持。");
    expect(() =>
      parseConfigImportJson(
        JSON.stringify({
          schemaVersion: 1,
          source: "linuxdo-friends",
          exportedAt: "2026-06-28T00:00:00.000Z",
          friends: {},
          settings: { refreshIntervalMinutes: "bad" }
        })
      )
    ).toThrow("配置文件的刷新间隔不正确。");
    expect(() =>
      parseConfigImportJson(
        JSON.stringify({
          schemaVersion: 1,
          source: "linuxdo-friends",
          exportedAt: "2026-06-28T00:00:00.000Z",
          friends: {},
          settings: { refreshIntervalMinutes: 60, timedActivityRefreshScopeMode: "bad" }
        })
      )
    ).toThrow("配置文件的定时刷新范围不正确。");
    expect(() =>
      parseConfigImportJson(
        JSON.stringify({
          schemaVersion: 1,
          source: "linuxdo-friends",
          exportedAt: "2026-06-28T00:00:00.000Z",
          friends: {},
          settings: { refreshIntervalMinutes: 60, timedActivityRefreshIntervalMinutes: 9 / 60 }
        })
      )
    ).toThrow("配置文件的定时刷新间隔不正确。");
    expect(() =>
      parseConfigImportJson(
        JSON.stringify({
          schemaVersion: 1,
          source: "linuxdo-friends",
          exportedAt: "2026-06-28T00:00:00.000Z",
          friends: {},
          settings: { refreshIntervalMinutes: 60, requestStatsAutoSyncEnabled: "yes" }
        })
      )
    ).toThrow("配置文件的请求统计自动同步设置不正确。");
    expect(() =>
      parseConfigImportJson(
        JSON.stringify({
          schemaVersion: 1,
          source: "linuxdo-friends",
          exportedAt: "2026-06-28T00:00:00.000Z",
          friends: {},
          settings: { refreshIntervalMinutes: 60, laoFindsBrowserNotificationsEnabled: "yes" }
        })
      )
    ).toThrow("配置文件的佬有料浏览器通知设置不正确。");
    expect(() =>
      parseConfigImportJson(
        JSON.stringify({
          schemaVersion: 1,
          source: "linuxdo-friends",
          exportedAt: "2026-06-28T00:00:00.000Z",
          friends: {},
          settings: { refreshIntervalMinutes: 60, laoFindsManualNotificationsEnabled: "yes" }
        })
      )
    ).toThrow("配置文件的手动打捞通知设置不正确。");
    expect(() =>
      parseConfigImportJson(
        JSON.stringify({
          schemaVersion: 1,
          source: "linuxdo-friends",
          exportedAt: "2026-06-28T00:00:00.000Z",
          friends: {},
          settings: { refreshIntervalMinutes: 60, laoFindsTelegramNotificationsEnabled: "yes" }
        })
      )
    ).toThrow("配置文件的 Telegram 通知总开关设置不正确。");
    expect(() =>
      parseConfigImportJson(
        JSON.stringify({
          schemaVersion: 1,
          source: "linuxdo-friends",
          exportedAt: "2026-06-28T00:00:00.000Z",
          friends: { neo: { username: "neo", groups: [1] } },
          settings: {}
        })
      )
    ).toThrow("佬朋友分组格式不正确。");
  });

  it("applies import as overwrite and clears derived state", () => {
    const file = parseConfigImportJson(
      JSON.stringify({
        schemaVersion: 1,
        source: "linuxdo-friends",
        exportedAt: "2026-06-28T00:00:00.000Z",
        friends: {
          neo: {
            username: "neo",
            note: "",
            groups: [],
            pinned: false,
            activityKinds: ["boost"],
            upgradedAt: "2026-06-28T00:00:00.000Z",
            updatedAt: "2026-06-28T00:00:00.000Z"
          }
        },
        dredgeRules: [
          currentRule({
            id: "rule-1",
            name: "AI",
            enabled: true,
            mode: "allow",
            usernames: "all",
            kinds: ["topic"],
            patterns: ["AI"]
          })
        ],
        laoFindsStartedAt: "2026-06-28T00:00:00.000Z",
        requestStats: {
          total: 4,
          byFamily: { activity: 4 },
          days: {
            "2026-07-02": {
              date: "2026-07-02",
              total: 4,
              hours: { "12": 4 },
              byFamily: { activity: 4 }
            }
          }
        },
        settings: {
          refreshIntervalMinutes: 90,
          openActivityLinksInPage: true,
          timedActivityRefreshEnabled: true,
          requestStatsAutoSyncEnabled: true
        }
      })
    );
    const { state } = applyConfigImport(
      file,
      "2026-06-28T00:01:00.000Z",
      { ...defaultAppState, laoFindsStartedAt: "2026-06-27T00:00:00.000Z" }
    );

    expect(state.friends).toEqual(file.friends);
    expect(state.dredgeRules).toEqual(file.dredgeRules);
    expect(state.laoFindsStartedAt).toBe("2026-06-27T00:00:00.000Z");
    expect(state.requestStats).toEqual(file.requestStats);
    expect(state.laoFindsItems).toEqual({});
    expect(state.settings.refreshIntervalMinutes).toBe(90);
    expect(state.settings.openActivityLinksInPage).toBe(true);
    expect(state.settings.timedActivityRefreshEnabled).toBe(false);
    expect(state.settings.requestStatsAutoSyncEnabled).toBe(false);
    expect(state.settings.laoFindsBrowserNotificationsEnabled).toBe(true);
    expect(state.settings.laoFindsManualNotificationsEnabled).toBe(false);
    expect(state.settings.laoFindsTelegramNotificationsEnabled).toBe(false);
    expect(state.activity).toEqual({});
    expect(state.currentAccount).toBeUndefined();
    expect(state.lastSync?.message).toBe("已导入 1 位佬朋友配置。");
  });

  it("creates an opaque stable fingerprint for migratable config only", async () => {
    const base: AppState = {
      ...defaultAppState,
      friends: {
        neo: {
          username: "neo",
          note: "NAS",
          groups: ["ops"],
          pinned: true,
          activityKinds: ["topic"],
          upgradedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      dredgeRules: [
        currentRule({
          id: "rule-ai",
          name: "AI",
          enabled: true,
          mode: "allow",
          usernames: ["neo"],
          kinds: ["topic"],
          patterns: ["AI"]
        })
      ],
      laoFindsStartedAt: "2026-06-28T00:00:00.000Z",
      settings: {
        ...defaultAppState.settings,
        refreshIntervalMinutes: 90,
        telegramBotToken: "bot-secret-token",
        telegramChatId: "chat-secret-id"
      }
    };
    const sameDifferentRuntimeState = {
      ...base,
      currentAccount: { username: "lafish", verifiedAt: "2026-06-28T00:00:00.000Z", source: "latest_header" as const },
      activity: {
        neo: {
          username: "neo",
          refreshedAt: "2026-06-28T00:01:00.000Z",
          items: [{ id: "topic:neo:1", username: "neo", kind: "topic" as const, title: "Runtime only" }]
        }
      },
      avatarCache: {
        neo: {
          username: "neo",
          sourceUrl: "https://linux.do/avatar.png",
          dataUrl: "data:image/png;base64,abc",
          contentType: "image/png",
          byteLength: 3,
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      lastSync: { ok: true as const, source: "manual" as const, message: "runtime", refreshedAt: "2026-06-28T00:02:00.000Z" }
    };
    const changedScope = {
      ...base,
      friends: {
        ...base.friends,
        neo: { ...base.friends.neo, activityKinds: ["reply" as const] }
      }
    };
    const changedNote = {
      ...base,
      friends: {
        ...base.friends,
        neo: { ...base.friends.neo, note: "homelab" }
      }
    };
    const changedRule = {
      ...base,
      dredgeRules: [{ ...base.dredgeRules[0], cases: currentRule({ patterns: ["LLM"] }).cases }]
    };
    const changedSettings = {
      ...base,
      settings: { ...base.settings, openActivityLinksInPage: false }
    };
    const changedTimedRefreshEnabled = {
      ...base,
      settings: { ...base.settings, timedActivityRefreshEnabled: true }
    };
    const changedRequestStatsAutoSync = {
      ...base,
      settings: { ...base.settings, requestStatsAutoSyncEnabled: true }
    };
    const changedTimedRefreshScopeMode = {
      ...base,
      settings: { ...base.settings, timedActivityRefreshScopeMode: "all" as const }
    };
    const changedTimedRefreshInterval = {
      ...base,
      settings: { ...base.settings, timedActivityRefreshIntervalMinutes: 240 }
    };
    const changedBrowserNotifications = {
      ...base,
      settings: { ...base.settings, laoFindsBrowserNotificationsEnabled: !base.settings.laoFindsBrowserNotificationsEnabled }
    };
    const changedManualNotifications = {
      ...base,
      settings: { ...base.settings, laoFindsManualNotificationsEnabled: !base.settings.laoFindsManualNotificationsEnabled }
    };
    const changedTelegramNotifications = {
      ...base,
      settings: { ...base.settings, laoFindsTelegramNotificationsEnabled: !base.settings.laoFindsTelegramNotificationsEnabled }
    };
    const changedStartedAt = {
      ...base,
      laoFindsStartedAt: "2026-06-28T00:01:00.000Z"
    };
    const changedStats = {
      ...base,
      requestStats: {
        total: 99,
        byFamily: { activity: 99 as const },
        days: {
          "2026-07-02": {
            date: "2026-07-02",
            total: 99,
            hours: { "09": 99 },
            byFamily: { activity: 99 as const }
          }
        }
      }
    };

    const fingerprint = await createConfigFingerprint(base);

    expect(fingerprint).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fingerprint).toBe(await createConfigFingerprint(sameDifferentRuntimeState));
    expect(fingerprint).not.toBe(await createConfigFingerprint(changedScope));
    expect(fingerprint).not.toBe(await createConfigFingerprint(changedNote));
    expect(fingerprint).not.toBe(await createConfigFingerprint(changedRule));
    expect(fingerprint).not.toBe(await createConfigFingerprint(changedSettings));
    expect(fingerprint).not.toBe(await createConfigFingerprint(changedTimedRefreshScopeMode));
    expect(fingerprint).not.toBe(await createConfigFingerprint(changedTimedRefreshInterval));
    expect(fingerprint).not.toBe(await createConfigFingerprint(changedBrowserNotifications));
    expect(fingerprint).not.toBe(await createConfigFingerprint(changedManualNotifications));
    expect(fingerprint).not.toBe(await createConfigFingerprint(changedTelegramNotifications));
    expect(fingerprint).toBe(await createConfigFingerprint(changedTimedRefreshEnabled));
    expect(fingerprint).toBe(await createConfigFingerprint(changedRequestStatsAutoSync));
    expect(fingerprint).toBe(await createConfigFingerprint(changedStartedAt));
    expect(fingerprint).toBe(await createConfigFingerprint(changedStats));
    expect(fingerprint).toBe(await createConfigFingerprint({ ...base }));
    expect(fingerprint).not.toContain("neo");
    expect(fingerprint).not.toContain("NAS");
    expect(fingerprint).not.toContain("LLM");
    expect(fingerprint).not.toContain("bot-secret-token");
    expect(fingerprint).not.toContain("chat-secret-id");
    expect(fingerprint).not.toContain("{");
  });
});

describe("dredge expression config versions", () => {
  it("migrates v1 files with v2 rules and round-trips them as v3 files with v4 rules", () => {
    const legacy = {
      ...createConfigExport(defaultAppState), schemaVersion: 1,
      dredgeRules: [{
        schemaVersion: 2, id: "old-rule", name: "Old", enabled: true, mode: "allow", usernames: "all",
        kinds: ["topic", "like"], patterns: ["AI|LLM"], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z"
      }]
    };
    const parsed = parseConfigImportJson(JSON.stringify(legacy));
    expect(parsed.schemaVersion).toBe(3);
    expect(parsed.dredgeRules[0]).toMatchObject({ schemaVersion: 4, id: "old-rule", createdAt: legacy.dredgeRules[0].createdAt, updatedAt: legacy.dredgeRules[0].updatedAt });
    expect(caseKinds(parsed.dredgeRules[0])).toEqual(["topic", "like"]);
    expect(parsed.dredgeRules[0]).not.toHaveProperty("patterns");
    const local = { ...defaultAppState, laoFindsStartedAt: "2026-09-01T00:00:00.000Z" };
    const imported = applyConfigImport(parsed, "2026-09-02T00:00:00.000Z", local).state;
    expect(imported.laoFindsStartedAt).toBe(local.laoFindsStartedAt);
    const exported = createConfigExport(imported, parsed.exportedAt);
    expect(parseConfigImportJson(JSON.stringify(exported))).toEqual(exported);
  });

  it("rejects future outer and rule versions explicitly", () => {
    const file = createConfigExport(defaultAppState);
    expect(() => parseConfigImportJson(JSON.stringify({ ...file, schemaVersion: 99 }))).toThrow("配置文件版本不支持");
    expect(() => parseConfigImportJson(JSON.stringify({ ...file, dredgeRules: [{ ...currentRule(), schemaVersion: 99 }] }))).toThrow("打捞规则版本不支持");
  });
});

function currentRule(patch: Partial<LegacyDredgeRule> = {}): DredgeRule {
  return normalizeDredgeRule({
    schemaVersion: 2,
    id: "rule",
    name: "Rule",
    enabled: true,
    mode: "allow",
    usernames: "all",
    kinds: ["topic", "reply", "boost", "reaction", "like"],
    patterns: [],
    createdAt: "2026-06-28T00:00:00.000Z",
    updatedAt: "2026-06-28T00:00:00.000Z",
    ...patch
  });
}

function caseKinds(rule: DredgeRule): string[] {
  return rule.cases.map((ruleCase) => ruleCase.kind);
}
