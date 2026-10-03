import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Blob as NodeBlob } from "node:buffer";
import { createConfigFingerprint as createConfigFingerprintForTest } from "../domain/configTransfer";
import { normalizeDredgeRule } from "../domain/laoFinds";
import { DREDGE_RULE_MIGRATION_BACKUP_STORAGE_KEY } from "../storage/storage";
import { EMOJI_CATALOG_STORAGE_KEY } from "../storage/emojiCatalogStorage";
import { EMOJI_CATALOG_ALARM } from "./emojiCatalog";
import { EMOJI_IMAGE_ALARM } from "./emojiImages";
import { bundledEmojiEntries } from "../domain/bundledEmoji";
import { defaultAppState } from "../domain/defaultState";
import { addFriendFromProfile, updateFriend, upsertFollowedUser } from "../domain/friends";
import { isBackgroundCommand } from "../messages/contracts";
import { PAGE_SCRIPT_STATUS_STORAGE_KEY } from "../storage/pageScriptStatusStorage";
import { SITE_DATA_PROGRESS_STORAGE_KEY } from "../storage/siteDataProgressStorage";
import { CLOUD_AUTH_STORAGE_KEY } from "../storage/cloudAuthStorage";
import { TIMED_ACTIVITY_SESSION_STORAGE_KEY } from "../storage/timedActivityRefreshSessionStorage";
import { createMockStorage } from "../test/mockStorage";
import type { ActivityRefreshKind, AppState, DredgeExpression, DredgeRule, Username } from "../shared/types";
import { defaultEmojiImageProgress, type EmojiImageRecord } from "../domain/emojiImages";
import { EMOJI_IMAGE_PROGRESS_KEY } from "../storage/emojiImageProgressStorage";

describe("message contracts", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    try {
      vi.clearAllTimers();
    } catch {
      // Some tests use real timers only; timer cleanup is best-effort.
    }
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("accepts known commands", () => {
    expect(isBackgroundCommand({ type: "prioritizeEmojiImages", urls: ["https://linux.do/images/emoji/heart.png?v=16"] })).toBe(true);
    expect(isBackgroundCommand({ type: "prioritizeEmojiImages", urls: ["https://example.com/image.png"] })).toBe(false);
    expect(isBackgroundCommand({ type: "prioritizeEmojiImages", urls: Array(201).fill("https://linux.do/a.png") })).toBe(false);
    expect(isBackgroundCommand({ type: "lookupFriendProfile", username: "neil" })).toBe(true);
    expect(isBackgroundCommand({ type: "identifyCurrentAccount" })).toBe(true);
    expect(isBackgroundCommand({ type: "addFriendFromKnownUser", user: { username: "neil", name: "Neo" } })).toBe(true);
    expect(
      isBackgroundCommand({
        type: "addFriendFromKnownUser",
        user: { username: "neil" },
        profile: { username: "neil", name: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }
      })
    ).toBe(true);
    expect(isBackgroundCommand({ type: "addFriendByProfile", username: "neil" })).toBe(true);
    expect(isBackgroundCommand({ type: "updateFriend", username: "neil", patch: { activityKinds: [] } })).toBe(true);
    expect(isBackgroundCommand({ type: "updateFriend", username: "neil", patch: { activityKinds: ["reply", "boost"] } })).toBe(true);
    expect(isBackgroundCommand({ type: "refreshFriendProfiles", usernames: ["neil"] })).toBe(true);
    expect(isBackgroundCommand({ type: "refreshFriendActivity", usernames: ["neil"] })).toBe(true);
    expect(isBackgroundCommand({ type: "refreshFriendActivity", scope: { kind: "boost", usernames: ["neil"] } })).toBe(true);
    expect(isBackgroundCommand({ type: "refreshFriendActivity", scope: { kind: "boost", usernames: ["neil"] }, trigger: "timed", timedRunId: "run-1" })).toBe(true);
    expect(isBackgroundCommand({ type: "refreshFriendActivity", scope: { kind: "boost", usernames: ["neil"] }, trigger: "manual", timedRunId: "run-1" })).toBe(true);
    expect(
      isBackgroundCommand({
        type: "upsertDredgeRule",
        rule: { schemaVersion: 2, id: "rule-1", name: "AI", mode: "allow", usernames: ["neil"], kinds: ["topic"], patterns: ["AI"] }
      })
    ).toBe(true);
    expect(isBackgroundCommand({ type: "removeDredgeRule", id: "rule-1" })).toBe(true);
    expect(isBackgroundCommand({ type: "resetLaoFindsStartedAt" })).toBe(true);
    expect(isBackgroundCommand({ type: "completeRuleDerivedLaoFindsDredge", startedAt: "2026-06-28T00:00:00.000Z", scopes: [{ kind: "topic", usernames: ["neo"] }], trigger: "manual" })).toBe(true);
    expect(isBackgroundCommand({ type: "markLaoFindsItemRead", id: "item-1", read: true })).toBe(true);
    expect(isBackgroundCommand({ type: "archiveLaoFindsItem", id: "item-1", archived: true })).toBe(true);
    expect(isBackgroundCommand({ type: "deleteLaoFindsItem", id: "item-1" })).toBe(true);
    expect(isBackgroundCommand({ type: "clearLaoFindsItems" })).toBe(true);
    expect(isBackgroundCommand({ type: "cacheAvatars", usernames: ["neil"] })).toBe(true);
    expect(isBackgroundCommand({ type: "getSiteDataProgress" })).toBe(true);
    expect(isBackgroundCommand({ type: "getPageScriptStatus" })).toBe(true);
    expect(isBackgroundCommand({ type: "getUpdateCheck" })).toBe(true);
    expect(isBackgroundCommand({ type: "checkForUpdates" })).toBe(true);
    expect(isBackgroundCommand({ type: "checkForUpdates", force: true })).toBe(true);
    expect(isBackgroundCommand({ type: "getCloudArchiveLocalState" })).toBe(true);
    expect(isBackgroundCommand({ type: "getCloudConfigStatus" })).toBe(true);
    expect(isBackgroundCommand({ type: "bindCloudSave" })).toBe(true);
    expect(isBackgroundCommand({ type: "cloudSaveExchangeCode", code: "code-1" })).toBe(true);
    expect(isBackgroundCommand({ type: "backupCloudConfig" })).toBe(true);
    expect(isBackgroundCommand({ type: "restoreCloudConfig" })).toBe(true);
    expect(isBackgroundCommand({ type: "clearCloudBinding" })).toBe(true);
    expect(isBackgroundCommand({ type: "repairLinuxDoPageScript", tabId: 123 })).toBe(true);
    expect(isBackgroundCommand({ type: "activateLinuxDoPageTab", tabId: 123 })).toBe(true);
    expect(isBackgroundCommand({ type: "openSidePanel" })).toBe(true);
    expect(isBackgroundCommand({ type: "openOptionsPage" })).toBe(true);
    expect(isBackgroundCommand({ type: "openOptionsPage", hash: "#cloud-backup" })).toBe(true);
    expect(isBackgroundCommand({ type: "openLinuxDoHome" })).toBe(true);
    expect(isBackgroundCommand({ type: "openActivityLink", url: "https://linux.do/t/topic/1/2" })).toBe(true);
    expect(isBackgroundCommand({ type: "openActivityLink", url: "/t/topic/1/2" })).toBe(true);
    expect(isBackgroundCommand({ type: "updateSettings", settings: { requestStatsAutoSyncEnabled: true } })).toBe(true);
    expect(isBackgroundCommand({ type: "exportConfig" })).toBe(true);
    expect(isBackgroundCommand({ type: "importConfig", json: "{}" })).toBe(true);
    expect(isBackgroundCommand({ type: "clearCache" })).toBe(true);
    expect(isBackgroundCommand({ type: "resetExtension" })).toBe(true);
  });

  it("rejects unknown commands", () => {
    expect(isBackgroundCommand({ type: "solveCloudflareChallenge" })).toBe(false);
    expect(isBackgroundCommand({ type: "upgradeToFriend", username: "neil" })).toBe(false);
  });

  it("rejects malformed known commands before dispatch", () => {
    expect(isBackgroundCommand({ type: "lookupFriendProfile" })).toBe(false);
    expect(isBackgroundCommand({ type: "addFriendFromKnownUser", user: { name: "No username" } })).toBe(false);
    expect(isBackgroundCommand({ type: "addFriendByProfile" })).toBe(false);
    expect(isBackgroundCommand({ type: "openOptionsPage", hash: "cloud-backup" })).toBe(false);
    expect(isBackgroundCommand({ type: "refreshFriendProfiles", usernames: ["ok", ""] })).toBe(false);
    expect(isBackgroundCommand({ type: "cacheAvatars", usernames: ["ok", ""] })).toBe(false);
    expect(isBackgroundCommand({ type: "repairLinuxDoPageScript", tabId: 0 })).toBe(false);
    expect(isBackgroundCommand({ type: "activateLinuxDoPageTab" })).toBe(false);
    expect(isBackgroundCommand({ type: "activateLinuxDoPageTab", tabId: 0 })).toBe(false);
    expect(isBackgroundCommand({ type: "checkForUpdates", force: "yes" })).toBe(false);
    expect(isBackgroundCommand({ type: "refreshFriendActivity", scope: { kind: "bad", usernames: ["ok"] } })).toBe(false);
    expect(isBackgroundCommand({ type: "refreshFriendActivity", scope: { kind: "boost" }, trigger: "timed" })).toBe(false);
    expect(isBackgroundCommand({ type: "refreshFriendActivity", scope: { kind: "boost" }, timedRunId: "run-1" })).toBe(false);
    expect(isBackgroundCommand({ type: "refreshFriendActivity", scope: { kind: "boost" }, trigger: "manual", timedRunId: "" })).toBe(false);
    expect(isBackgroundCommand({ type: "refreshFriendActivity", scope: { kind: "boost" }, trigger: "bad", timedRunId: "run-1" })).toBe(false);
    expect(isBackgroundCommand({ type: "upsertDredgeRule", rule: { usernames: [""] } })).toBe(false);
    expect(isBackgroundCommand({ type: "upsertDredgeRule", rule: { kinds: ["bad"] } })).toBe(false);
    expect(isBackgroundCommand({ type: "upsertDredgeRule", rule: { keywords: ["AI"] } })).toBe(false);
    expect(isBackgroundCommand({ type: "upsertDredgeRule", rule: { mode: "deny" } })).toBe(false);
    expect(isBackgroundCommand({ type: "upsertDredgeRule", rule: { patterns: ["AI", 1] } })).toBe(false);
    expect(isBackgroundCommand({ type: "removeDredgeRule", id: "" })).toBe(false);
    expect(isBackgroundCommand({ type: "completeRuleDerivedLaoFindsDredge", startedAt: "bad", scopes: [{ kind: "topic", usernames: ["neo"] }], trigger: "manual" })).toBe(false);
    expect(isBackgroundCommand({ type: "completeRuleDerivedLaoFindsDredge", startedAt: "2026-06-28T00:00:00.000Z", scopes: [{ kind: "bad", usernames: ["neo"] }], trigger: "manual" })).toBe(false);
    expect(isBackgroundCommand({ type: "completeRuleDerivedLaoFindsDredge", startedAt: "2026-06-28T00:00:00.000Z", scopes: [{ kind: "topic", usernames: ["neo"] }] })).toBe(false);
    expect(isBackgroundCommand({ type: "completeRuleDerivedLaoFindsDredge", startedAt: "2026-06-28T00:00:00.000Z", scopes: [{ kind: "topic", usernames: ["neo"] }], trigger: "bad" })).toBe(false);
    expect(isBackgroundCommand({ type: "markLaoFindsItemRead", id: "item-1", read: "yes" })).toBe(false);
    expect(isBackgroundCommand({ type: "archiveLaoFindsItem", id: "item-1", archived: "yes" })).toBe(false);
    expect(isBackgroundCommand({ type: "deleteLaoFindsItem", id: "" })).toBe(false);
    expect(isBackgroundCommand({ type: "updateFriend", username: "neil", patch: { activityKinds: ["bad"] } })).toBe(false);
    expect(isBackgroundCommand({ type: "seedFollowedUser", user: { name: "No username" } })).toBe(false);
    expect(isBackgroundCommand({ type: "updateSettings", settings: { refreshIntervalMinutes: 1 } })).toBe(false);
    expect(isBackgroundCommand({ type: "updateSettings", settings: { refreshIntervalMinutes: 5 } })).toBe(false);
    expect(isBackgroundCommand({ type: "updateSettings", settings: { timedActivityRefreshScopeMode: "bad" } })).toBe(false);
    expect(isBackgroundCommand({ type: "updateSettings", settings: { timedActivityRefreshIntervalMinutes: 9 / 60 } })).toBe(false);
    expect(isBackgroundCommand({ type: "updateSettings", settings: { timedActivityRefreshIntervalMinutes: 5 } })).toBe(true);
    expect(isBackgroundCommand({ type: "updateSettings", settings: { requestStatsAutoSyncEnabled: "yes" } })).toBe(false);
    expect(isBackgroundCommand({ type: "openActivityLink", url: "https://example.com/t/topic/1" })).toBe(false);
    expect(isBackgroundCommand({ type: "importConfig", json: "" })).toBe(false);
  });

  it("keeps MVP-only refresh toggles disabled at the service-worker boundary", async () => {
    const { send } = await setupWorker();
    const response = await send({
      type: "updateSettings",
      settings: { allowAutoRefresh: true, allowInactiveTabFallback: true, openActivityLinksInPage: true, refreshIntervalMinutes: 60 }
    });
    expect(response).toMatchObject({
      ok: true,
      data: {
        settings: {
          allowAutoRefresh: false,
          allowInactiveTabFallback: false,
          openActivityLinksInPage: true,
          refreshIntervalMinutes: 60
        }
      }
    });
  });

  it("waits for the startup migration before serving state and keeps an untouched backup", async () => {
    const legacy = { ...laoFindsNotificationState(), dredgeRules: [{ schemaVersion: 2, id: "old", name: "Old", enabled: true, mode: "allow", usernames: "all", kinds: ["reply"], patterns: ["AI"], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z" }] };
    let releaseWrite!: () => void;
    const heldWrite = new Promise<void>((resolve) => { releaseWrite = resolve; });
    const { send, localStorage } = await setupWorker({ initialState: legacy, configureLocalStorage(storage) {
      const originalSet = storage.set.bind(storage);
      vi.spyOn(storage, "set").mockImplementation(async (values) => {
        if (DREDGE_RULE_MIGRATION_BACKUP_STORAGE_KEY in values) await heldWrite;
        await originalSet(values);
      });
    } });
    const settled = vi.fn();
    const response = send({ type: "getState" }).then((value) => { settled(); return value; });
    await flushAsync();
    expect(settled).not.toHaveBeenCalled();
    expect(localStorage.dump().linuxdoFriendsState).toEqual(legacy);
    releaseWrite();
    expect(await response).toMatchObject({ ok: true, data: { dredgeRules: [{ id: "old", schemaVersion: 4 }], laoFindsStartedAt: legacy.laoFindsStartedAt, laoFindsItems: legacy.laoFindsItems } });
    expect(localStorage.dump()[DREDGE_RULE_MIGRATION_BACKUP_STORAGE_KEY]).toEqual(legacy);
  });

  it("does not let a pending startup migration resurrect data after a full reset", async () => {
    const legacy = { ...defaultAppState, dredgeRules: [{ schemaVersion: 2, id: "old", name: "Old", enabled: true, mode: "allow", usernames: "all", kinds: ["reply"], patterns: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z" }] };
    let releaseWrite!: () => void;
    const heldWrite = new Promise<void>((resolve) => { releaseWrite = resolve; });
    const { send, localStorage } = await setupWorker({ initialState: legacy, configureLocalStorage(storage) {
      const originalSet = storage.set.bind(storage);
      vi.spyOn(storage, "set").mockImplementation(async (values) => {
        if (DREDGE_RULE_MIGRATION_BACKUP_STORAGE_KEY in values) await heldWrite;
        await originalSet(values);
      });
    } });
    const resetting = send({ type: "resetExtension" });
    await flushAsync();
    releaseWrite();
    await resetting;
    await flushAsync();
    expect((localStorage.dump().linuxdoFriendsState as AppState).dredgeRules).toEqual([]);
    expect(localStorage.dump()).not.toHaveProperty(DREDGE_RULE_MIGRATION_BACKUP_STORAGE_KEY);
  });

  it("reports a migration error without writing data and still allows an explicit reset", async () => {
    const invalid = { ...defaultAppState, dredgeRules: [{ schemaVersion: 99, id: "future" }] };
    const { send, localStorage } = await setupWorker({ initialState: invalid });
    expect(await send({ type: "getState" })).toMatchObject({ ok: false, error: "打捞规则版本不支持。" });
    expect(localStorage.dump().linuxdoFriendsState).toEqual(invalid);
    expect(localStorage.dump()).not.toHaveProperty(DREDGE_RULE_MIGRATION_BACKUP_STORAGE_KEY);
    expect(await send({ type: "resetExtension" })).toMatchObject({ ok: true, data: { dredgeRules: [] } });
    expect(await send({ type: "getState" })).toMatchObject({ ok: true, data: { dredgeRules: [] } });
  });

  it("serves and refreshes the emoji catalog while preserving the dredge start point and rule references", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ custom: [{ name: "heart", url: "/images/emoji/heart.png" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    const state = laoFindsNotificationState();
    const { send, localStorage } = await setupWorker({ initialState: state, initialEmojiCatalog: { schemaVersion: 1, entries: [] } });
    expect(await send({ type: "getEmojiCatalog" })).toMatchObject({ ok: true, data: { entries: expect.arrayContaining([expect.objectContaining({ name: "heart" })]) } });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await send({ type: "refreshEmojiCatalog", force: true })).toMatchObject({ ok: true, data: { entries: [{ name: "heart", group: "custom" }] } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith("https://linux.do/emojis.json", expect.any(Object));
    const saved = localStorage.dump().linuxdoFriendsState as AppState;
    expect(saved.laoFindsStartedAt).toBe(state.laoFindsStartedAt);
    expect(saved.laoFindsItems).toEqual(state.laoFindsItems);
    expect(saved.dredgeRules).toEqual(state.dredgeRules);
    expect(saved.requestStats).toMatchObject({ total: 1, byFamily: { emoji: 1 } });
  });

  it("keeps bundled images ready when the first online catalog refresh fails", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("offline"); });
    vi.stubGlobal("fetch", fetchImpl);
    const worker = await setupWorker({ initialEmojiCatalog: { schemaVersion: 1, entries: [] } });
    expect(await worker.send({ type: "refreshEmojiCatalog", force: true })).toMatchObject({ ok: true, data: { lastError: expect.any(String) } });
    await flushAsync();
    expect(await worker.send({ type: "getEmojiImageProgress" })).toMatchObject({ ok: true, data: { phase: "complete", bundled: bundledEmojiEntries.length, total: 0, failed: 0 } });
    expect(worker.imageStore.inventory).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reads cached emoji files for own linux.do and extension senders without a network request", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const worker = await setupWorker();
    await flushAsync();
    const epoch = await worker.imageStore.getEpoch();
    const record: EmojiImageRecord = {
      url: "https://linux.do/uploads/hugs.png?v=15", names: ["hugs"], cachedAt: "2026-09-30T00:00:00.000Z",
      contentType: "image/png", byteLength: 3, blob: new NodeBlob([new Uint8Array([0, 128, 255])], { type: "image/png" }) as unknown as Blob
    };
    await worker.imageStore.put(record, epoch);
    const before = worker.localStorage.dump().linuxdoFriendsState;
    for (const url of ["https://linux.do/t/topic/1", "chrome-extension://linuxdo-friends/src/side-panel/index.html"]) {
      expect(await worker.send({ type: "getCachedEmojiImage", name: "hugs", url: "https://linux.do/uploads/hugs.png?v=16" }, { id: "linuxdo-friends", url })).toMatchObject({
        ok: true, data: { found: true, base64: "AID/", url: record.url, names: ["hugs"], cacheEpoch: epoch, byteLength: 3 }
      });
    }
    expect(await worker.send({ type: "getCachedEmojiImage", name: "unknown" }, { id: "linuxdo-friends", url: "https://linux.do/" })).toEqual({ ok: true, data: { found: false, cacheEpoch: epoch } });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(worker.localStorage.dump().linuxdoFriendsState).toEqual(before);
  });

  it("rejects cached image reads with invalid senders or parameters before accessing files", async () => {
    const worker = await setupWorker();
    for (const sender of [{}, { id: "another", url: "https://linux.do/" }, { id: "linuxdo-friends", url: "https://example.com/" }]) {
      expect(await worker.send({ type: "getCachedEmojiImage", name: "hugs" }, sender)).toMatchObject({ ok: false, error: expect.stringContaining("来源") });
    }
    expect(await worker.send({ type: "getCachedEmojiImage", name: "hugs", url: "https://example.com/a.png" }, { id: "linuxdo-friends", url: "https://linux.do/" })).toMatchObject({ ok: false, reason: "unknown_command" });
    expect(worker.imageStore.get).not.toHaveBeenCalled();
  });

  it("does not block cached image reads on an active catalog request", async () => {
    const pending = createPendingJsonFetch({ custom: [] });
    vi.stubGlobal("fetch", pending.fetchImpl);
    const worker = await setupWorker();
    const refreshing = worker.send({ type: "refreshEmojiCatalog", force: true });
    await flushAsync();
    let result: unknown;
    const reading = worker.send({ type: "getCachedEmojiImage", name: "unknown" }, { id: "linuxdo-friends", url: "https://linux.do/" }).then((response) => { result = response; });
    await flushAsync();
    const beforeCatalogCompletes = result;
    pending.release();
    await Promise.all([refreshing, reading]);
    expect(beforeCatalogCompletes).toMatchObject({ ok: true, data: { found: false } });
    expect(pending.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps image downloads outside AppState writes and cancels late files when clearing", async () => {
    let finish!: (response: Response) => void;
    const fetchImpl = vi.fn((_url: unknown, _init?: RequestInit) => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal("fetch", fetchImpl);
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1, height: 1, close() {} })));
    const worker = await setupWorker({
      initialState: defaultAppState,
      initialEmojiCatalog: { schemaVersion: 1, entries: [{ name: "heart", url: "https://linux.do/images/emoji/heart.png", group: "test" }], lastSuccessAt: new Date().toISOString() }
    });
    await flushAsync();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await worker.send({ type: "getEmojiImageProgress" })).toMatchObject({ ok: true, data: { phase: "downloading", total: 1 } });
    expect(await worker.send({ type: "updateSettings", settings: { openActivityLinksInPage: false } })).toMatchObject({ ok: true, data: { settings: { openActivityLinksInPage: false } } });
    expect(await worker.send({ type: "clearCache" })).toMatchObject({ ok: true });
    expect(worker.imageStore.clear).not.toHaveBeenCalled();
    expect(await worker.send({ type: "clearEmojiImageCache" })).toMatchObject({ ok: true, data: { phase: "paused", pauseReason: "cleared", userPaused: true } });
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
    finish(new Response("png", { headers: { "content-type": "image/png" } }));
    await flushAsync();
    expect(worker.imageStore.put).not.toHaveBeenCalled();
    await worker.triggerStartup();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(worker.localStorage.dump()[EMOJI_CATALOG_STORAGE_KEY]).toMatchObject({ entries: [{ name: "heart" }] });
    expect(worker.localStorage.dump()[EMOJI_IMAGE_PROGRESS_KEY]).toMatchObject({ userPaused: true, cached: 0 });
    expect((worker.localStorage.dump().linuxdoFriendsState as AppState).requestStats.total).toBe(0);
  });

  it("does not wait for an image request to finish a full reset", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    const worker = await setupWorker({
      initialEmojiCatalog: { schemaVersion: 1, entries: [{ name: "heart", url: "https://linux.do/images/emoji/heart.png", group: "test" }], lastSuccessAt: new Date().toISOString() }
    });
    await flushAsync();
    expect(await worker.send({ type: "resetExtension" })).toMatchObject({ ok: true });
    expect(worker.imageStore.clear).toHaveBeenCalledTimes(1);
    finish(new Response("png", { headers: { "content-type": "image/png" } }));
    await flushAsync();
    expect(worker.imageStore.put).not.toHaveBeenCalled();
    expect(worker.localStorage.dump()[EMOJI_IMAGE_PROGRESS_KEY]).toMatchObject({ phase: "complete", total: 0, bundled: bundledEmojiEntries.length });
    expect(worker.localStorage.dump()[EMOJI_CATALOG_STORAGE_KEY]).toMatchObject({ entries: [] });
  });

  it("resets core configuration and explicitly reports an unavailable image store", async () => {
    const worker = await setupWorker({ initialState: laoFindsNotificationState() });
    worker.imageStore.clear.mockRejectedValueOnce(new Error("IndexedDB unavailable"));
    const response = await worker.send({ type: "resetExtension" });
    expect(response).toMatchObject({ ok: true, data: { dredgeRules: [], lastSync: { ok: false, message: expect.stringContaining("下载图片未能清理") } } });
    expect((worker.localStorage.dump().linuxdoFriendsState as AppState).dredgeRules).toEqual([]);
    expect(await worker.send({ type: "getEmojiImageProgress" })).toMatchObject({ ok: true, data: { userPaused: true } });
  });

  it("uses a ready page once when the image server cooldown expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const startedAt = Date.parse("2026-09-29T00:00:00Z");
    vi.setSystemTime(startedAt);
    const fetchImpl = vi.fn(async () => new Response("challenge", { status: 403, headers: { "cf-mitigated": "challenge", "retry-after": "60" } }));
    vi.stubGlobal("fetch", fetchImpl);
    const worker = await setupWorker({
      initialEmojiCatalog: { schemaVersion: 1, entries: [{ name: "heart", url: "https://linux.do/images/emoji/heart.png", group: "test" }], lastSuccessAt: new Date().toISOString() },
      configureLocalStorage: (storage) => { void storage.set({ [EMOJI_IMAGE_PROGRESS_KEY]: { ...defaultEmojiImageProgress(), phase: "paused", pauseReason: "challenge", retryAt: new Date(startedAt + 86400000).toISOString(), rateLimitUntil: new Date(startedAt + 60000).toISOString() } }); }
    });
    const heartbeat = { type: "linuxdoFriends.pageHeartbeat", url: "https://linux.do/latest", status: "ready", hasLauncher: true };
    const sender = { tab: { id: 777, url: "https://linux.do/latest", active: true } as chrome.tabs.Tab };
    await worker.send(heartbeat, sender);
    await flushAsync();
    expect(fetchImpl).not.toHaveBeenCalled();
    vi.setSystemTime(startedAt + 30000);
    await worker.send(heartbeat, sender);
    vi.setSystemTime(startedAt + 60000);
    await worker.triggerAlarm(EMOJI_IMAGE_ALARM);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await worker.send({ type: "getEmojiImageProgress" })).toMatchObject({ ok: true, data: { phase: "paused", pageRecoveryUsed: true } });
    vi.setSystemTime(startedAt + 120000);
    await worker.send(heartbeat, sender);
    await worker.triggerAlarm(EMOJI_IMAGE_ALARM);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("returns an emoji busy result while a profile request is pending", async () => {
    const pending = createPendingJsonFetch({ user: { username: "neo", name: "Neo" } });
    vi.stubGlobal("fetch", pending.fetchImpl);
    const { send } = await setupWorker({ initialEmojiCatalog: { schemaVersion: 1, entries: [] } });
    const profile = send({ type: "lookupFriendProfile", username: "neo" });
    await flushAsync();
    expect(pending.fetchImpl).toHaveBeenCalledTimes(1);
    const response = await send({ type: "refreshEmojiCatalog", force: true });
    expect(response).toMatchObject({ ok: true, data: { entries: expect.arrayContaining([expect.objectContaining({ name: "heart" })]), lastError: "后台任务正在运行，请稍后更新表情目录。" } });
    expect(pending.fetchImpl).toHaveBeenCalledTimes(1);
    pending.release();
    await profile;
  });

  it("serves migrated state and page status without waiting for a pending emoji fetch", async () => {
    const pending = createPendingJsonFetch({ custom: [{ name: "loaded" }] });
    vi.stubGlobal("fetch", pending.fetchImpl);
    const legacy = {
      ...defaultAppState,
      laoFindsStartedAt: "2026-09-01T00:00:00.000Z",
      dredgeRules: [{ schemaVersion: 2, id: "old", name: "Old", enabled: true, mode: "allow", usernames: "all", kinds: ["reply"], patterns: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z" }]
    };
    const { send } = await setupWorker({ initialState: legacy, initialEmojiCatalog: { schemaVersion: 1, entries: [] } });
    const refreshing = send({ type: "refreshEmojiCatalog", force: true });
    await flushAsync();
    expect(pending.fetchImpl).toHaveBeenCalledTimes(1);
    let stateResponse: unknown;
    let pageResponse: unknown;
    const readingState = send({ type: "getState" }).then((response) => { stateResponse = response; });
    const readingPage = send({ type: "getPageScriptStatus" }).then((response) => { pageResponse = response; });
    await flushAsync();
    const stateBeforeCompletion = stateResponse;
    const pageBeforeCompletion = pageResponse;
    pending.release();
    await Promise.all([refreshing, readingState, readingPage]);
    expect(stateBeforeCompletion).toMatchObject({ ok: true, data: { dredgeRules: [{ id: "old", schemaVersion: 4 }], laoFindsStartedAt: legacy.laoFindsStartedAt, requestStats: { total: 0 } } });
    expect(pageBeforeCompletion).toMatchObject({ ok: true, data: { status: "missing", connectedCount: 0 } });
  });

  it("recovers a challenged emoji catalog once on the busy retry alarm while ready heartbeats continue", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const startedAt = Date.parse("2026-09-29T00:00:00.000Z");
    vi.setSystemTime(startedAt);
    const pending = createPendingJsonFetch({ user: { username: "neo", name: "Neo" } });
    vi.stubGlobal("fetch", pending.fetchImpl);
    const pageRequest = vi.fn(async () => ({
      ok: true,
      catalog: { custom: [{ name: "recovered" }] },
      requestCount: 1,
      requestAttemptedAts: [new Date().toISOString()]
    }));
    const { send, triggerAlarm, localStorage, alarms } = await setupWorker({
      initialEmojiCatalog: { schemaVersion: 1, entries: [], waitingForPage: true, nextRetryAt: new Date(startedAt + 24 * 60 * 60 * 1000).toISOString() },
      tabs: {
        query: vi.fn(async () => [{ id: 777, url: "https://linux.do/latest", active: true } as chrome.tabs.Tab]),
        sendMessage: pageRequest
      }
    });
    const profile = send({ type: "lookupFriendProfile", username: "neo" });
    await flushAsync();
    expect(pending.fetchImpl).toHaveBeenCalledTimes(1);
    const heartbeat = { type: "linuxdoFriends.pageHeartbeat", url: "https://linux.do/latest", status: "ready", hasLauncher: true };
    const sender = { tab: { id: 777, url: "https://linux.do/latest", active: true } as chrome.tabs.Tab };
    await send(heartbeat, sender);
    await flushAsync();
    expect(pageRequest).not.toHaveBeenCalled();
    expect(alarms.create).toHaveBeenCalledWith(EMOJI_CATALOG_ALARM, { when: startedAt + 60_000 });
    expect(localStorage.dump()[EMOJI_CATALOG_STORAGE_KEY]).toMatchObject({ waitingForPage: true });

    vi.setSystemTime(startedAt + 30_000);
    await send(heartbeat, sender);
    pending.release();
    await profile;
    vi.setSystemTime(startedAt + 60_000);
    await triggerAlarm(EMOJI_CATALOG_ALARM);
    await send({ type: "getState" });
    expect(pageRequest).toHaveBeenCalledExactlyOnceWith(777, { type: "linuxdoFriends.extractEmojis" });
    expect(localStorage.dump()[EMOJI_CATALOG_STORAGE_KEY]).toMatchObject({ entries: [{ name: "recovered", group: "custom" }], lastSuccessAt: new Date(startedAt + 60_000).toISOString() });
    expect(localStorage.dump()[EMOJI_CATALOG_STORAGE_KEY]).not.toHaveProperty("waitingForPage", true);
    expect((localStorage.dump().linuxdoFriendsState as AppState).requestStats.byFamily.emoji).toBe(1);

    for (const offset of [70_000, 80_000, 90_000]) {
      vi.setSystemTime(startedAt + offset);
      await send(heartbeat, sender);
      await triggerAlarm(EMOJI_CATALOG_ALARM);
    }
    expect(pageRequest).toHaveBeenCalledTimes(1);
    expect(pending.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not resurrect emoji cache or request stats when a refresh completes during reset", async () => {
    const pending = createPendingJsonFetch({ custom: [{ name: "stale" }] });
    vi.stubGlobal("fetch", pending.fetchImpl);
    const { send, localStorage } = await setupWorker({ initialState: laoFindsNotificationState(), initialEmojiCatalog: { schemaVersion: 1, entries: [] } });
    const refreshing = send({ type: "refreshEmojiCatalog", force: true });
    await flushAsync();
    expect(pending.fetchImpl).toHaveBeenCalledTimes(1);
    const resetting = send({ type: "resetExtension" });
    await flushAsync();
    pending.release();
    await Promise.all([refreshing, resetting]);
    expect(localStorage.dump()[EMOJI_CATALOG_STORAGE_KEY]).toEqual({ schemaVersion: 1, entries: [] });
    expect((localStorage.dump().linuxdoFriendsState as AppState).requestStats.total).toBe(0);
    expect((localStorage.dump().linuxdoFriendsState as AppState).dredgeRules).toEqual([]);
  });

  it("clears all Lao Finds items through the service-worker command", async () => {
    const state: AppState = {
      ...defaultAppState,
      laoFindsStartedAt: "2026-06-27T00:00:00.000Z",
      laoFindsItems: {
        "topic:neo:1": {
          id: "topic:neo:1",
          activityId: "topic:neo:1",
          collectedAt: "2026-06-28T00:05:00.000Z",
          matchedRuleIds: ["rule-ai"],
          activity: {
            id: "topic:neo:1",
            username: "neo",
            kind: "topic",
            title: "AI 新话题",
            url: "/t/topic/1",
            occurredAt: "2026-06-28T00:04:00.000Z"
          }
        }
      }
    };
    const { send } = await setupWorker({ initialState: state });

    const response = await send({ type: "clearLaoFindsItems" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        laoFindsItems: {},
        laoFindsStartedAt: "2026-06-27T00:00:00.000Z"
      }
    });
  });

  it("advances lao finds start point only for the completed current rule-derived scope set", async () => {
    const state: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      laoFindsStartedAt: "2026-06-27T00:00:00.000Z",
      dredgeRules: [
        dredgeRuleFixture({ id: "rule-topic", name: "Topic", username: "neo", kind: "topic" })
      ]
    };
    const { send } = await setupWorker({
      initialState: state
    });

    const mismatch = await send({
      type: "completeRuleDerivedLaoFindsDredge",
      startedAt: "2026-06-28T00:00:00.000Z",
      scopes: [{ kind: "boost", usernames: ["neo"] }],
      trigger: "manual"
    });
    const response = await send({
      type: "completeRuleDerivedLaoFindsDredge",
      startedAt: "2026-06-28T00:00:00.000Z",
      scopes: [{ kind: "topic", usernames: ["neo"] }],
      trigger: "manual"
    });

    expect(mismatch).toMatchObject({
      ok: true,
      data: {
        laoFindsStartedAt: "2026-06-27T00:00:00.000Z",
        lastSync: {
          ok: true,
          source: "manual",
          message: "打捞已完成，但打捞规则范围已变化，未更新打捞起点。"
        }
      }
    });
    expect(response).toMatchObject({
      ok: true,
      data: { laoFindsStartedAt: "2026-06-28T00:00:00.000Z" }
    });
  });

  it("sends Lao Finds notifications for automatic completed rule-derived dredges", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const state = laoFindsNotificationState({
      telegramBotToken: "bot-token",
      telegramChatId: "chat-id",
      laoFindsTelegramNotificationsEnabled: true,
      laoFindsBrowserNotificationsEnabled: true
    });
    const { send, notifications } = await setupWorker({ initialState: state });

    const response = await send({
      type: "completeRuleDerivedLaoFindsDredge",
      startedAt: "2026-06-28T00:00:00.000Z",
      scopes: [{ kind: "topic", usernames: ["neo"] }],
      trigger: "timed"
    });
    for (let index = 0; index < 8; index += 1) await Promise.resolve();

    expect(response).toMatchObject({ ok: true, data: { laoFindsStartedAt: "2026-06-28T00:00:00.000Z" } });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.stringMatching(/^linuxdoFriends\.laoFinds\./),
      expect.objectContaining({
        iconUrl: "chrome-extension://linuxdo-friends/icons/icon-128.png",
        title: "佬有料有新收录",
        message: "自动捞料新增 1 条，点击查看佬有料。"
      })
    );
    expect(fetch).toHaveBeenCalledWith(
      "https://api.telegram.org/botbot-token/sendMessage",
      expect.objectContaining({ body: expect.stringContaining("佬有料 自动捞料新增 1 条") })
    );
  });

  it("keeps automatic browser notifications when telegram digest delivery is disabled by default", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const state = laoFindsNotificationState({
      telegramBotToken: "bot-token",
      telegramChatId: "chat-id",
      laoFindsBrowserNotificationsEnabled: true
    });
    const { send, notifications } = await setupWorker({ initialState: state });

    const response = await send({
      type: "completeRuleDerivedLaoFindsDredge",
      startedAt: "2026-06-28T00:00:00.000Z",
      scopes: [{ kind: "topic", usernames: ["neo"] }],
      trigger: "timed"
    });
    for (let index = 0; index < 8; index += 1) await Promise.resolve();

    expect(response).toMatchObject({ ok: true, data: { laoFindsStartedAt: "2026-06-28T00:00:00.000Z" } });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.stringMatching(/^linuxdoFriends\.laoFinds\./),
      expect.objectContaining({ message: "自动捞料新增 1 条，点击查看佬有料。" })
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends Lao Finds notifications when a completed all-scope timed run covers rule-derived scopes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const state = laoFindsNotificationState({
      telegramBotToken: "bot-token",
      telegramChatId: "chat-id",
      laoFindsTelegramNotificationsEnabled: true,
      laoFindsBrowserNotificationsEnabled: true
    });
    const { send, notifications } = await setupWorker({ initialState: state });

    const response = await send({
      type: "completeRuleDerivedLaoFindsDredge",
      startedAt: "2026-06-28T00:00:00.000Z",
      scopes: [{ kind: "all" }],
      trigger: "timed"
    });

    expect(response).toMatchObject({ ok: true, data: { laoFindsStartedAt: "2026-06-28T00:00:00.000Z" } });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.stringMatching(/^linuxdoFriends\.laoFinds\./),
      expect.objectContaining({ message: "自动捞料新增 1 条，点击查看佬有料。" })
    );
    expect(fetch).toHaveBeenCalledWith(
      "https://api.telegram.org/botbot-token/sendMessage",
      expect.objectContaining({ body: expect.stringContaining("佬有料 自动捞料新增 1 条") })
    );
  });

  it("notifies only current-run Lao Finds items", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const state = laoFindsNotificationState({
      telegramBotToken: "bot-token",
      telegramChatId: "chat-id",
      laoFindsTelegramNotificationsEnabled: true,
      laoFindsBrowserNotificationsEnabled: true
    });
    const { send, notifications } = await setupWorker({
      initialState: {
        ...state,
        laoFindsItems: {
          ...state.laoFindsItems,
          "topic:neo:old": {
            id: "topic:neo:old",
            activityId: "topic:neo:old",
            collectedAt: "2026-06-27T23:59:59.000Z",
            matchedRuleIds: ["rule-topic"],
            activity: {
              id: "topic:neo:old",
              username: "neo",
              kind: "topic",
              title: "旧收录",
              url: "/t/topic/old",
              occurredAt: "2026-06-27T23:59:00.000Z"
            }
          }
        }
      }
    });

    await send({
      type: "completeRuleDerivedLaoFindsDredge",
      startedAt: "2026-06-28T00:00:00.000Z",
      scopes: [{ kind: "topic", usernames: ["neo"] }],
      trigger: "timed"
    });

    expect(notifications.create).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ message: "自动捞料新增 1 条，点击查看佬有料。" }));
    expect(fetch).toHaveBeenCalledWith(
      "https://api.telegram.org/botbot-token/sendMessage",
      expect.objectContaining({
        body: expect.stringContaining("AI 工具")
      })
    );
    expect(fetch).not.toHaveBeenCalledWith(
      "https://api.telegram.org/botbot-token/sendMessage",
      expect.objectContaining({
        body: expect.stringContaining("旧收录")
      })
    );
  });

  it("does not send Telegram for ordinary activity isNew refresh results", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const state: AppState = {
      ...defaultAppState,
      settings: { ...defaultAppState.settings, telegramBotToken: "bot-token", telegramChatId: "chat-id" },
      activity: {
        neo: {
          username: "neo",
          refreshedAt: "2026-06-28T00:00:00.000Z",
          items: [{ id: "old", username: "neo", kind: "topic", title: "旧普通动态", isNew: true }]
        }
      }
    };
    const { send } = await setupWorker({ initialState: state });

    await send({ type: "refreshFriendActivity", scope: { kind: "all" } });
    for (let index = 0; index < 4; index += 1) await Promise.resolve();

    expect(fetch).not.toHaveBeenCalledWith("https://api.telegram.org/botbot-token/sendMessage", expect.anything());
  });

  it("still sends Telegram when the browser notification surface fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const state = laoFindsNotificationState({
      telegramBotToken: "bot-token",
      telegramChatId: "chat-id",
      laoFindsTelegramNotificationsEnabled: true
    });
    const { send, notifications } = await setupWorker({ initialState: state });
    notifications.create.mockRejectedValueOnce(new Error("notifications unavailable"));

    await send({
      type: "completeRuleDerivedLaoFindsDredge",
      startedAt: "2026-06-28T00:00:00.000Z",
      scopes: [{ kind: "topic", usernames: ["neo"] }],
      trigger: "timed"
    });
    for (let index = 0; index < 8; index += 1) await Promise.resolve();

    expect(notifications.create).toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledWith("https://api.telegram.org/botbot-token/sendMessage", expect.anything());
  });

  it("does not notify for manual completed dredges by default", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const { send, notifications } = await setupWorker({
      initialState: laoFindsNotificationState({ telegramBotToken: "bot-token", telegramChatId: "chat-id" })
    });

    await send({
      type: "completeRuleDerivedLaoFindsDredge",
      startedAt: "2026-06-28T00:00:00.000Z",
      scopes: [{ kind: "topic", usernames: ["neo"] }],
      trigger: "manual"
    });
    for (let index = 0; index < 8; index += 1) await Promise.resolve();

    expect(notifications.create).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends manual Lao Finds notifications when the manual setting is enabled", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const { send, notifications } = await setupWorker({
      initialState: laoFindsNotificationState({
        telegramBotToken: "bot-token",
        telegramChatId: "chat-id",
        laoFindsTelegramNotificationsEnabled: true,
        laoFindsManualNotificationsEnabled: true
      })
    });

    await send({
      type: "completeRuleDerivedLaoFindsDredge",
      startedAt: "2026-06-28T00:00:00.000Z",
      scopes: [{ kind: "topic", usernames: ["neo"] }],
      trigger: "manual"
    });
    for (let index = 0; index < 8; index += 1) await Promise.resolve();

    expect(notifications.create).toHaveBeenCalledWith(
      expect.stringMatching(/^linuxdoFriends\.laoFinds\./),
      expect.objectContaining({ message: "手动打捞新增 1 条，点击查看佬有料。" })
    );
    expect(fetch).toHaveBeenCalledWith(
      "https://api.telegram.org/botbot-token/sendMessage",
      expect.objectContaining({ body: expect.stringContaining("佬有料 手动打捞新增 1 条") })
    );
  });

  it("keeps Telegram test sending independent from the digest switch", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const { send } = await setupWorker({
      initialState: {
        ...defaultAppState,
        settings: {
          ...defaultAppState.settings,
          laoFindsTelegramNotificationsEnabled: false,
          telegramBotToken: "bot-token",
          telegramChatId: "chat-id"
        }
      }
    });

    const response = await send({ type: "testTelegramNotification", credentials: { kind: "saved" } });

    expect(response).toEqual({ ok: true, data: "已发送测试消息。" });
    expect(fetch).toHaveBeenCalledWith(
      "https://api.telegram.org/botbot-token/sendMessage",
      expect.objectContaining({ body: expect.stringContaining("佬朋友测试消息") })
    );
  });

  it("uses draft Telegram credentials for one-off tests without mutating saved settings", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const { send, localStorage } = await setupWorker({
      initialState: {
        ...defaultAppState,
        settings: {
          ...defaultAppState.settings,
          telegramBotToken: "saved-token",
          telegramChatId: "saved-chat"
        }
      }
    });

    const response = await send({ type: "testTelegramNotification", credentials: { kind: "draft", botToken: " draft-token ", chatId: " draft-chat " } });

    expect(response).toEqual({ ok: true, data: "已发送测试消息。" });
    expect(fetch).toHaveBeenCalledWith(
      "https://api.telegram.org/botdraft-token/sendMessage",
      expect.objectContaining({ body: expect.stringContaining("draft-chat") })
    );
    expect((localStorage.dump().linuxdoFriendsState as AppState).settings).toMatchObject({
      telegramBotToken: "saved-token",
      telegramChatId: "saved-chat"
    });
  });

  it("does not mix partial draft Telegram test credentials with saved credentials", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { send } = await setupWorker({
      initialState: {
        ...defaultAppState,
        settings: {
          ...defaultAppState.settings,
          telegramBotToken: "saved-token",
          telegramChatId: "saved-chat"
        }
      }
    });

    const response = await send({ type: "testTelegramNotification", credentials: { kind: "draft", botToken: "draft-token", chatId: "" } });

    expect(response).toEqual({ ok: false, error: "请先填写 Bot Token 和 Chat ID。" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("records failed direct linux.do attempts for non-mutating profile lookup", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("blocked", { status: 403 })));
    const { send, localStorage } = await setupWorker();

    const response = await send({ type: "lookupFriendProfile", username: "neo" });

    expect(response).toMatchObject({ ok: false, reason: "blocked" });
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: {
        requestStats: {
          total: 1,
          byFamily: { profile: 1 }
        }
      }
    });
  });

  it("buckets direct linux.do request stats at attempt time instead of completion time", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 1, 23, 59));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        vi.setSystemTime(new Date(2026, 6, 2, 0, 1));
        return new Response("blocked", { status: 403 });
      })
    );
    try {
      const { send, localStorage } = await setupWorker();

      const response = await send({ type: "lookupFriendProfile", username: "neo" });

      expect(response).toMatchObject({ ok: false, reason: "blocked" });
      expect(localStorage.dump()).toMatchObject({
        linuxdoFriendsState: {
          requestStats: {
            total: 1,
            days: {
              "2026-07-01": {
                total: 1,
                hours: { "23": 1 },
                byFamily: { profile: 1 }
              }
            }
          }
        }
      });
      expect((localStorage.dump().linuxdoFriendsState as AppState).requestStats.days["2026-07-02"]).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears paused timed activity refresh session when timed refresh is re-enabled", async () => {
    const pausedState: AppState = {
      ...defaultAppState,
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: false
      }
    };
    const { send, sessionStorage } = await setupWorker({
      initialState: pausedState,
      initialSession: {
        [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
          pausedReason: "challenge",
          pausedMessage: "遇到浏览器验证页面，已停止请求。",
          lastFailureAt: "2026-06-30T00:00:00.000Z",
          pendingDue: true,
          nextDueAt: "2026-06-30T01:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }
      }
    });

    const response = await send({
      type: "updateSettings",
      settings: { timedActivityRefreshEnabled: true }
    });

    expect(response).toMatchObject({
      ok: true,
      data: {
        settings: {
          timedActivityRefreshEnabled: true
        }
      }
    });
    expect(sessionStorage.dump()).toMatchObject({
      [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
        pendingDue: false,
        nextDueAt: expect.any(String)
      }
    });
    const timedSession = sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY] as Record<string, unknown>;
    expect(timedSession.nextDueAt).not.toBe("2026-06-30T00:00:00.000Z");
    expect(timedSession).not.toHaveProperty("pausedReason");
    expect(timedSession).not.toHaveProperty("pausedMessage");
    expect(timedSession).not.toHaveProperty("lastFailureAt");
  });

  it("clears active timed activity run state when timed refresh is disabled", async () => {
    const activeState: AppState = {
      ...defaultAppState,
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: true
      }
    };
    const { send, sessionStorage } = await setupWorker({
      initialState: activeState,
      initialSession: {
        [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
          activeRunId: "timed-activity:running",
          pendingDue: true,
          nextDueAt: "2026-06-30T00:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }
      }
    });

    await send({ type: "updateSettings", settings: { timedActivityRefreshEnabled: false } });

    const timedSession = sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY] as Record<string, unknown>;
    expect(timedSession.pendingDue).toBe(false);
    expect(timedSession).not.toHaveProperty("activeRunId");
  });

  it("invalidates stale no-rule timed session state when dredge rules become targetable", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const activeState: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: false,
        timedActivityRefreshScopeMode: "rules"
      },
      dredgeRules: []
    };
    const { send, sessionStorage } = await setupWorker({
      initialState: activeState,
      initialSession: {
        [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
          noTargetAt: "2026-06-30T00:00:00.000Z",
          noTargetMessage: "没有启用规则",
          nextDueAt: "2026-06-30T02:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }
      }
    });

    await send({
      type: "upsertDredgeRule",
      rule: {
        schemaVersion: 3,
        name: "Neo",
        enabled: true,
        mode: "allow",
        usernames: ["neo"],
        kinds: ["topic"],
        expression: null
      }
    });
    await send({ type: "updateSettings", settings: { timedActivityRefreshEnabled: true } });

    const timedSession = sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY] as Record<string, unknown>;
    expect(timedSession).not.toHaveProperty("noTargetAt");
    expect(timedSession).not.toHaveProperty("noTargetMessage");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps stale no-rule timed session state when timed dredging is re-enabled without targets", async () => {
    const activeState: AppState = {
      ...defaultAppState,
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: false,
        timedActivityRefreshScopeMode: "rules"
      },
      dredgeRules: []
    };
    const { send, sessionStorage } = await setupWorker({
      initialState: activeState,
      initialSession: {
        [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
          noTargetAt: "2026-06-30T00:00:00.000Z",
          noTargetMessage: "没有启用规则",
          nextDueAt: "2026-06-30T02:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }
      }
    });

    await send({ type: "updateSettings", settings: { timedActivityRefreshEnabled: true } });

    expect(sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY]).toMatchObject({
      noTargetAt: "2026-06-30T00:00:00.000Z",
      noTargetMessage: "没有启用规则"
    });
  });

  it("invalidates stale no-rule timed session state when target inputs become targetable", async () => {
    const staleNoTargetSession = {
      noTargetAt: "2026-06-30T00:00:00.000Z",
      noTargetMessage: "没有启用规则",
      nextDueAt: "2026-06-30T02:00:00.000Z",
      updatedAt: "2026-06-30T00:00:00.000Z"
    };

    const modeWorker = await setupWorker({
      initialState: addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      initialSession: { [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: staleNoTargetSession }
    });
    await modeWorker.send({ type: "updateSettings", settings: { timedActivityRefreshScopeMode: "all" } });
    expect(modeWorker.sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY]).not.toHaveProperty("noTargetMessage");

    vi.resetModules();
    vi.unstubAllGlobals();
    const friendState = updateFriend(
      {
        ...addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
        dredgeRules: [
          dredgeRuleFixture({ id: "rule-neo", name: "Neo", username: "neo", kind: "topic" })
        ]
      },
      "neo",
      { activityKinds: [] }
    );
    const friendWorker = await setupWorker({
      initialState: friendState,
      initialSession: { [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: staleNoTargetSession }
    });
    await friendWorker.send({ type: "updateFriend", username: "neo", patch: { activityKinds: ["topic"] } });
    expect(friendWorker.sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY]).not.toHaveProperty("noTargetMessage");

    vi.resetModules();
    vi.unstubAllGlobals();
    const combinedSettingsWorker = await setupWorker({
      initialState: {
        ...defaultAppState,
        settings: { ...defaultAppState.settings, timedActivityRefreshEnabled: true, timedActivityRefreshScopeMode: "rules" }
      },
      initialSession: { [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: staleNoTargetSession }
    });
    await combinedSettingsWorker.send({ type: "updateSettings", settings: { timedActivityRefreshEnabled: false, timedActivityRefreshScopeMode: "all" } });
    expect(combinedSettingsWorker.sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY]).not.toHaveProperty("noTargetAt");
    expect(combinedSettingsWorker.sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY]).not.toHaveProperty("noTargetMessage");
  });

  it("rejects friend updates after the target friend has been removed", async () => {
    const { send } = await setupWorker({ initialState: defaultAppState });

    await expect(send({ type: "updateFriend", username: "neo", patch: { note: "NAS" } })).resolves.toEqual({
      ok: false,
      error: "该用户已不在佬朋友中。"
    });
  });

  it("keeps no-rule timed session state when rule edits do not change timed targets", async () => {
    const activeState: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: false,
        timedActivityRefreshScopeMode: "rules"
      },
      dredgeRules: [
        dredgeRuleFixture({ id: "rule-ghost", name: "Ghost", username: "ghost", kind: "topic" })
      ]
    };
    const { send, sessionStorage } = await setupWorker({
      initialState: activeState,
      initialSession: {
        [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
          noTargetAt: "2026-06-30T00:00:00.000Z",
          noTargetMessage: "没有启用规则",
          nextDueAt: "2026-06-30T02:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }
      }
    });

    await send({ type: "upsertDredgeRule", rule: { id: "rule-ghost", name: "Ghost renamed" } });

    expect(sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY]).toMatchObject({
      noTargetAt: "2026-06-30T00:00:00.000Z",
      noTargetMessage: "没有启用规则"
    });
  });

  it("keeps no-rule timed session state when broad state replacement still has no timed targets", async () => {
    const staleNoTargetSession = {
      noTargetAt: "2026-06-30T00:00:00.000Z",
      noTargetMessage: "没有启用规则",
      nextDueAt: "2026-06-30T02:00:00.000Z",
      updatedAt: "2026-06-30T00:00:00.000Z"
    };
    const importWorker = await setupWorker({
      initialState: defaultAppState,
      initialSession: { [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: staleNoTargetSession }
    });
    await importWorker.send({
      type: "importConfig",
      json: JSON.stringify({
        schemaVersion: 1,
        source: "linuxdo-friends",
        exportedAt: "2026-06-30T00:00:00.000Z",
        friends: {},
        dredgeRules: []
      })
    });
    expect(importWorker.sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY]).toMatchObject({
      noTargetAt: "2026-06-30T00:00:00.000Z",
      noTargetMessage: "没有启用规则"
    });

    vi.resetModules();
    vi.unstubAllGlobals();
    const resetWorker = await setupWorker({
      initialState: defaultAppState,
      initialSession: { [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: staleNoTargetSession }
    });
    await resetWorker.send({ type: "resetExtension" });
    expect(resetWorker.sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY]).toMatchObject({
      noTargetAt: "2026-06-30T00:00:00.000Z",
      noTargetMessage: "没有启用规则"
    });
  });

  it("keeps a whole round exclusive and preserves an interval edit during its network request", async () => {
    let releaseFetch!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { releaseFetch = resolve; })));
    const initialState: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: new Date().toISOString() }),
      settings: { ...defaultAppState.settings, timedActivityRefreshEnabled: true },
      dredgeRules: [dredgeRuleFixture({ id: "topic-rule", name: "Topic", username: "neo", kind: "topic" })]
    };
    const { send } = await setupWorker({ initialState });
    await send({ type: "timedActivitySession", operation: "register", surfaceId: "panel" });
    const started = await send({ type: "beginDredgeRun", surfaceId: "panel", trigger: "timed" }) as { ok: true; data: { runId: string } };
    expect(started.ok).toBe(true);
    for (const command of [
      { type: "refreshFriendProfiles" }, { type: "syncFollowedUsers" },
      { type: "refreshFriendActivity", scope: { kind: "reply" } },
      { type: "setDredgeRuleEnabled", id: "topic-rule", enabled: false }
    ]) expect(await send(command)).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
    const refresh = send({ type: "refreshFriendActivity", scope: { kind: "topic", usernames: ["neo"] }, trigger: "timed", timedRunId: started.data.runId });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(await send({ type: "updateSettings", settings: { timedActivityRefreshIntervalMinutes: 59 / 60 } })).toMatchObject({ ok: true });
    releaseFetch(new Response(JSON.stringify({ topics: [] }), { status: 200 }));
    expect(await refresh).toMatchObject({ ok: true, data: { settings: { timedActivityRefreshIntervalMinutes: 59 / 60 }, lastSync: { ok: true } } });
    const finished = await send({ type: "finishDredgeRun", runId: started.data.runId, outcome: "success" }) as { ok: true; data: { lastFinishedAt: string; nextDueAt: string } };
    expect(Date.parse(finished.data.nextDueAt) - Date.parse(finished.data.lastFinishedAt)).toBe(59_000);
    expect(await send({ type: "setDredgeRuleEnabled", id: "topic-rule", enabled: false })).toMatchObject({ ok: true, data: { dredgeRules: [{ enabled: false }] } });
    expect(await send({ type: "setDredgeRuleEnabled", id: "missing", enabled: true })).toMatchObject({ ok: false });
  });

  it("returns a registered round even when the optional lease alarm fails", async () => {
    const state = addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: new Date().toISOString() });
    const { send, alarms } = await setupWorker({ initialState: {
      ...state, settings: { ...state.settings, timedActivityRefreshScopeMode: "all" }
    } });
    await send({ type: "timedActivitySession", operation: "register", surfaceId: "alarm-panel" });
    alarms.create.mockImplementation(async (name?: string) => { if (name === "linuxdoFriends.dredgeRunLease") throw new Error("alarm unavailable"); });
    const begun = await send({ type: "beginDredgeRun", surfaceId: "alarm-panel", trigger: "manual" }) as { ok: true; data: { runId: string } };
    expect(begun.ok).toBe(true);
    expect(begun.data.runId).toEqual(expect.any(String));
    const finished = await send({ type: "finishDredgeRun", runId: begun.data.runId, outcome: "cancel" }) as { ok: boolean; data: { activeRunId?: string } };
    expect(finished.ok).toBe(true);
    expect(finished.data.activeRunId).toBeUndefined();
  });

  it("stops a hanging standalone activity immediately and never commits its late result", async () => {
    let release!: (response: Response) => void;
    const request = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>((resolve) => { release = resolve; }));
    vi.stubGlobal("fetch", request);
    const initialState = { ...addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: new Date().toISOString() }),
      laoFindsStartedAt: "2026-01-01T00:00:00.000Z", settings: { ...defaultAppState.settings, timedActivityRefreshEnabled: true } };
    const { send, localStorage } = await setupWorker({ initialState });
    const refresh = send({ type: "refreshFriendActivity", scope: { kind: "all" } });
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const before = await send({ type: "getSiteDataProgress" }) as { ok: true; data: { taskId: string } };
    expect(before).toMatchObject({ data: { completed: 0, currentLabel: expect.stringContaining("neo"), requestStartedAt: expect.any(String) } });
    const stopped = await send({ type: "stopActivityRefresh", taskId: before.data.taskId });
    expect(stopped).toMatchObject({ ok: true, data: { stopped: true, state: { settings: { timedActivityRefreshEnabled: false }, laoFindsStartedAt: initialState.laoFindsStartedAt }, progress: { status: "cancelled" } } });
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(await refresh).toMatchObject({ ok: false, reason: "cancelled" });
    release(new Response(JSON.stringify({ user_actions: [] }), { status: 200 }));
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(1);
    expect(localStorage.dump().linuxdoFriendsState).toMatchObject({ laoFindsStartedAt: initialState.laoFindsStartedAt, activity: {}, laoFindsItems: {} });
    expect(await send({ type: "stopActivityRefresh", taskId: before.data.taskId })).toMatchObject({ ok: true, data: { stopped: true } });
  });

  it("stops scope gaps without rules and ignores old stop or completion after a new round", async () => {
    const base = addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: new Date().toISOString() });
    const { send } = await setupWorker({ initialState: { ...base, settings: { ...base.settings, timedActivityRefreshEnabled: true, timedActivityRefreshScopeMode: "all" } } });
    await send({ type: "timedActivitySession", operation: "register", surfaceId: "stop-panel" });
    const first = await send({ type: "beginDredgeRun", surfaceId: "stop-panel", trigger: "manual" }) as { ok: true; data: { runId: string; startedAt: string } };
    expect(await send({ type: "stopActivityRefresh", runId: first.data.runId })).toMatchObject({ ok: true, data: { stopped: true, session: { pendingDue: false }, state: { settings: { timedActivityRefreshEnabled: false } } } });
    const second = await send({ type: "beginDredgeRun", surfaceId: "stop-panel", trigger: "manual" }) as { ok: true; data: { runId: string } };
    expect(second.ok).toBe(true);
    expect(await send({ type: "stopActivityRefresh", runId: first.data.runId })).toMatchObject({ ok: true, data: { stopped: false, session: { activeRunId: second.data.runId } } });
    expect(await send({ type: "completeRuleDerivedLaoFindsDredge", runId: first.data.runId, startedAt: first.data.startedAt, scopes: [{ kind: "all" }], trigger: "manual" })).toMatchObject({ ok: false });
    expect(await send({ type: "finishDredgeRun", runId: first.data.runId, outcome: "success" })).toMatchObject({ ok: true, data: { activeRunId: second.data.runId } });
  });

  it("bounds an unresponsive page request and sends its cancellation without trying another tab", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>challenge</html>", { status: 403, headers: { "cf-mitigated": "challenge" } })));
    const { send, tabs } = await setupWorker({ initialState: addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: new Date().toISOString() }), tabs: {
      query: vi.fn(async () => [{ id: 1 }, { id: 2 }]),
      sendMessage: vi.fn((_tabId: number, message: { type: string }) => message.type === "linuxdoFriends.extractActivity" ? new Promise(() => undefined) : Promise.resolve({ ok: true }))
    } });
    const refresh = send({ type: "refreshFriendActivity", scope: { kind: "reply" } });
    await vi.waitFor(() => expect(tabs.sendMessage).toHaveBeenCalledWith(1, expect.objectContaining({ type: "linuxdoFriends.extractActivity" })));
    await vi.advanceTimersByTimeAsync(35_001);
    expect(await refresh).toMatchObject({ ok: true, data: { lastSync: { ok: false, reason: "timeout", source: "existing_tab", message: expect.stringContaining("35 秒") } } });
    expect(tabs.sendMessage).toHaveBeenCalledWith(1, expect.objectContaining({ type: "linuxdoFriends.cancelActivityRequest", requestId: expect.any(String) }));
    expect(tabs.sendMessage.mock.calls.filter((call) => call[0] === 2)).toEqual([]);
    expect(await send({ type: "getSiteDataProgress" })).toMatchObject({ data: { status: "error", completed: 0 } });
  });

  it("warns when an old page rejects cancellation without delaying stop or replacing newer progress", async () => {
    let rejectCancel!: (reason: Error) => void;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("challenge", { status: 403, headers: { "cf-mitigated": "challenge" } })));
    const { send, runtime, tabs } = await setupWorker({ initialState: addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: new Date().toISOString() }), tabs: {
      query: vi.fn(async () => [{ id: 1 }]),
      sendMessage: vi.fn((_tabId: number, message: { type: string }) => message.type === "linuxdoFriends.cancelActivityRequest"
        ? new Promise((_resolve, reject) => { rejectCancel = reject; })
        : new Promise(() => undefined))
    } });
    for (const late of [false, true]) {
      const refresh = send({ type: "refreshFriendActivity", scope: { kind: "reply" } });
      await vi.waitFor(() => expect(tabs.sendMessage.mock.calls.filter((call) => call[1].type === "linuxdoFriends.extractActivity")).toHaveLength(late ? 2 : 1));
      const progress = await send({ type: "getSiteDataProgress" }) as { ok: true; data: { taskId: string } };
      expect(await send({ type: "stopActivityRefresh", taskId: progress.data.taskId })).toMatchObject({ ok: true, data: { stopped: true } });
      expect(await refresh).toMatchObject({ ok: false, reason: "cancelled" });
      if (late) {
        vi.mocked(fetch).mockResolvedValueOnce(profileResponse("Neo", "Neo"));
        await send({ type: "refreshFriendProfiles" });
      }
      rejectCancel(new Error("Unknown message"));
      if (late) {
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
        expect(await send({ type: "getSiteDataProgress" })).toMatchObject({ data: { taskType: "profiles", status: "success" } });
        expect((await send({ type: "getSiteDataProgress" }) as { data: { cancellationWarning?: string } }).data.cancellationWarning).toBeUndefined();
      } else {
        await vi.waitFor(() => expect(runtime.sendMessage).toHaveBeenCalledWith({ type: "linuxdoFriends.siteDataProgress", progress: expect.objectContaining({ taskId: progress.data.taskId, status: "cancelled", error: "已停止打捞，自动捞料已关闭", cancellationWarning: expect.stringContaining("刷新 linux.do 页面") }) }));
      }
    }
  });

  it("bounds notification delivery without rolling back already committed collection", async () => {
    vi.useFakeTimers();
    const state = laoFindsNotificationState({ laoFindsBrowserNotificationsEnabled: true });
    const { send, notifications, localStorage } = await setupWorker({ initialState: state });
    notifications.create.mockImplementation(() => new Promise(() => undefined));
    const completing = send({ type: "completeRuleDerivedLaoFindsDredge", startedAt: "2026-06-28T00:00:00.000Z", scopes: [{ kind: "topic", usernames: ["neo"] }], trigger: "timed" });
    await vi.waitFor(() => expect(notifications.create).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(30_001);
    expect(await completing).toMatchObject({ ok: true, data: { laoFindsStartedAt: "2026-06-28T00:00:00.000Z" } });
    expect(localStorage.dump().linuxdoFriendsState).toMatchObject({ laoFindsItems: state.laoFindsItems });
  });

  it("stops notification delivery while preserving collection and the original start", async () => {
    let requestSignal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      return new Promise(() => undefined);
    }));
    const state = laoFindsNotificationState({ timedActivityRefreshEnabled: true, laoFindsTelegramNotificationsEnabled: true, telegramBotToken: "test-token", telegramChatId: "test-chat" });
    state.laoFindsItems["topic:neo:1"].collectedAt = "2099-01-01T00:00:00.000Z";
    const { send, localStorage } = await setupWorker({ initialState: state });
    await send({ type: "timedActivitySession", operation: "register", surfaceId: "notifications-panel" });
    const begun = await send({ type: "beginDredgeRun", surfaceId: "notifications-panel", trigger: "timed" }) as { ok: true; data: { runId: string; startedAt: string } };
    const completing = send({ type: "completeRuleDerivedLaoFindsDredge", runId: begun.data.runId, startedAt: begun.data.startedAt, scopes: [{ kind: "topic", usernames: ["neo"] }], trigger: "timed" });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(await send({ type: "stopActivityRefresh", runId: begun.data.runId })).toMatchObject({ ok: true, data: { stopped: true, state: { settings: { timedActivityRefreshEnabled: false } } } });
    expect(requestSignal?.aborted).toBe(true);
    expect(await completing).toMatchObject({ ok: true, data: { settings: { timedActivityRefreshEnabled: false }, laoFindsStartedAt: state.laoFindsStartedAt } });
    expect(localStorage.dump().linuxdoFriendsState).toMatchObject({ laoFindsItems: state.laoFindsItems, laoFindsStartedAt: state.laoFindsStartedAt });
  });

  it("keeps committed scopes when stopping a later scope and does not advance the start", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ user_actions: [{ id: 10, action_type: 4, acting_username: "neo", created_at: "2026-06-29T00:00:00.000Z", title: "Saved topic", topic_id: 10, post_number: 1 }] }), { status: 200 }))
      .mockImplementationOnce(() => new Promise(() => undefined)));
    const state = laoFindsNotificationState({ timedActivityRefreshEnabled: true, timedActivityRefreshScopeMode: "all" });
    const { send, localStorage } = await setupWorker({ initialState: state });
    await send({ type: "timedActivitySession", operation: "register", surfaceId: "scopes-panel" });
    const begun = await send({ type: "beginDredgeRun", surfaceId: "scopes-panel", trigger: "timed" }) as { ok: true; data: { runId: string } };
    expect(await send({ type: "refreshFriendActivity", scope: { kind: "topic" }, trigger: "timed", timedRunId: begun.data.runId })).toMatchObject({ ok: true });
    const committed = localStorage.dump().linuxdoFriendsState as AppState;
    expect(committed.activity.neo.items).toHaveLength(1);
    const pending = send({ type: "refreshFriendActivity", scope: { kind: "reply" }, trigger: "timed", timedRunId: begun.data.runId });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(await send({ type: "stopActivityRefresh", runId: begun.data.runId })).toMatchObject({ ok: true, data: { stopped: true } });
    expect(await pending).toMatchObject({ ok: false, reason: "cancelled" });
    expect(localStorage.dump().linuxdoFriendsState).toMatchObject({ activity: committed.activity, laoFindsItems: committed.laoFindsItems, laoFindsStartedAt: state.laoFindsStartedAt });
  });

  it("retires a matching timed activity task when timed refresh is disabled", async () => {
    let releaseFetch: (response: Response) => void = () => undefined;
    const pendingFetch = new Promise<Response>((resolve) => {
      releaseFetch = resolve;
    });
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(pendingFetch));
    const activeState: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: true,
        timedActivityRefreshScopeMode: "all"
      }
    };
    const { send, runtime, sessionStorage } = await setupWorker({
      initialState: activeState,
      initialSession: {
        [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
          activeRunId: "timed-run-1",
          pendingDue: true,
          updatedAt: "2026-06-30T00:00:00.000Z"
        }
      }
    });

    await send({ type: "timedActivitySession", operation: "register", surfaceId: "test-panel" });
    const begun = await send({ type: "beginDredgeRun", surfaceId: "test-panel", trigger: "timed" }) as { ok: true; data: { runId: string } };
    expect(begun.ok).toBe(true);
    const timedRunId = begun.data.runId;

    const timedRefresh = send({ type: "refreshFriendActivity", scope: { kind: "boost", usernames: ["neo"] }, trigger: "timed", timedRunId });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await send({ type: "updateSettings", settings: { timedActivityRefreshEnabled: false } });
    const progressAfterDisable = await send({ type: "getSiteDataProgress" });
    releaseFetch(new Response(JSON.stringify({ boosts: [] }), { status: 200 }));
    await timedRefresh;

    expect(progressAfterDisable).toMatchObject({
      ok: true,
      data: {
        taskType: "activity",
        status: "cancelled",
        trigger: "timed",
        timedRunId,
        retiredReason: "timed_disabled",
        error: "已停止打捞，自动捞料已关闭"
      }
    });
    expect(sessionStorage.dump()).toMatchObject({
      [SITE_DATA_PROGRESS_STORAGE_KEY]: expect.objectContaining({ status: "cancelled", retiredReason: "timed_disabled", timedRunId })
    });
    expect(runtime.sendMessage).toHaveBeenCalledWith({
      type: "linuxdoFriends.siteDataProgress",
      progress: expect.objectContaining({ status: "cancelled", retiredReason: "timed_disabled", timedRunId })
    });
  });

  it("does not let a retired timed activity callback finish newer manual profile progress", async () => {
    let releaseTimedFetch: (response: Response) => void = () => undefined;
    const timedFetch = new Promise<Response>((resolve) => {
      releaseTimedFetch = resolve;
    });
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(timedFetch).mockResolvedValueOnce(profileResponse("Neo", "Neo")));
    const activeState: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: true,
        timedActivityRefreshScopeMode: "all"
      }
    };
    const { send, sessionStorage } = await setupWorker({
      initialState: activeState,
      initialSession: {
        [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
          activeRunId: "timed-run-1",
          pendingDue: true,
          updatedAt: "2026-06-30T00:00:00.000Z"
        }
      }
    });

    await send({ type: "timedActivitySession", operation: "register", surfaceId: "test-panel" });
    const begun = await send({ type: "beginDredgeRun", surfaceId: "test-panel", trigger: "timed" }) as { ok: true; data: { runId: string } };
    expect(begun.ok).toBe(true);
    const timedRunId = begun.data.runId;

    const timedRefresh = send({ type: "refreshFriendActivity", scope: { kind: "boost", usernames: ["neo"] }, trigger: "timed", timedRunId });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await send({ type: "updateSettings", settings: { timedActivityRefreshEnabled: false } });
    const manualRefresh = await send({ type: "refreshFriendProfiles" });
    releaseTimedFetch(new Response(JSON.stringify({ boosts: [] }), { status: 200 }));
    await timedRefresh;
    const progressAfterLateTimed = await send({ type: "getSiteDataProgress" });

    expect(manualRefresh).toMatchObject({
      ok: true,
      data: {
        friendProfiles: { neo: { name: "Neo" } },
        lastSync: { ok: true, source: "direct_fetch" }
      }
    });
    expect(progressAfterLateTimed).toMatchObject({
      ok: true,
      data: { taskType: "profiles", status: "success", currentLabel: "@neo" }
    });
    expect(sessionStorage.dump()).toMatchObject({
      [SITE_DATA_PROGRESS_STORAGE_KEY]: expect.objectContaining({ taskType: "profiles", status: "success", currentLabel: "@neo" })
    });
  });

  it("lets an unrelated manual refresh release its slot after timed refresh is disabled", async () => {
    let releaseManualFetch: (response: Response) => void = () => undefined;
    const manualFetch = new Promise<Response>((resolve) => {
      releaseManualFetch = resolve;
    });
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(manualFetch).mockResolvedValueOnce(profileResponse("Neo", "Neo")));
    const activeState: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: true
      }
    };
    const { send } = await setupWorker({
      initialState: activeState,
      initialSession: {
        [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
          activeRunId: "timed-run-1",
          pendingDue: true,
          updatedAt: "2026-06-30T00:00:00.000Z"
        }
      }
    });

    const manualRefresh = send({ type: "refreshFriendProfiles" });
    await Promise.resolve();
    await send({ type: "updateSettings", settings: { timedActivityRefreshEnabled: false } });
    releaseManualFetch(profileResponse("Neo", "Stale"));
    const staleManualRefresh = await manualRefresh;
    const progressAfterManualFinish = await send({ type: "getSiteDataProgress" });
    const laterManualRefresh = await send({ type: "refreshFriendProfiles" });

    expect(staleManualRefresh).toMatchObject({
      ok: true,
      data: {
        lastSync: { ok: false, message: "已导入配置，较早的刷新结果已丢弃。" }
      }
    });
    expect(progressAfterManualFinish).toMatchObject({
      ok: true,
      data: {
        taskType: "profiles",
        status: "error",
        error: "刷新结果已被较新的本地状态变更丢弃。"
      }
    });
    expect(laterManualRefresh).toMatchObject({
      ok: true,
      data: {
        friendProfiles: { neo: { name: "Neo" } },
        lastSync: { ok: true, source: "direct_fetch" }
      }
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("checks GitHub latest release and persists an available update", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ tag_name: "v1.1.0", html_url: "https://github.com/LeUKi/linuxdo-friends/releases/tag/v1.1.0" }), { status: 200 }))
    );
    const { send, localStorage } = await setupWorker();

    const response = await send({ type: "checkForUpdates", force: true });

    expect(response).toMatchObject({
      ok: true,
      data: {
        installedVersion: "1.0.0",
        latestVersion: "1.1.0",
        status: "update-available"
      }
    });
    expect(fetch).toHaveBeenCalledWith("https://api.github.com/repos/LeUKi/linuxdo-friends/releases/latest", expect.any(Object));
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsUpdateCheck: {
        installedVersion: "1.0.0",
        latestVersion: "1.1.0",
        status: "update-available"
      }
    });
  });

  it("reuses cached update checks within the 12-hour TTL", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const cached = {
      installedVersion: "1.0.0",
      latestReleaseUrl: "https://github.com/LeUKi/linuxdo-friends/releases/latest",
      status: "up-to-date",
      latestVersion: "1.0.0",
      checkedAt: new Date().toISOString(),
      source: "github_release"
    };
    const { send } = await setupWorker({ initialUpdateCheck: cached });

    const response = await send({ type: "checkForUpdates" });

    expect(response).toMatchObject({ ok: true, data: cached });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("deduplicates concurrent update checks before the cache is written", async () => {
    const { fetchImpl, release } = createPendingJsonFetch({
      tag_name: "v1.1.0",
      html_url: "https://github.com/LeUKi/linuxdo-friends/releases/tag/v1.1.0"
    });
    vi.stubGlobal("fetch", fetchImpl);
    const { send } = await setupWorker();

    const first = send({ type: "checkForUpdates", force: true });
    const second = send({ type: "checkForUpdates", force: true });
    await Promise.resolve();
    release();
    const [firstResponse, secondResponse] = await Promise.all([first, second]);

    expect(firstResponse).toMatchObject({ ok: true, data: { status: "update-available", latestVersion: "1.1.0" } });
    expect(secondResponse).toMatchObject({ ok: true, data: { status: "update-available", latestVersion: "1.1.0" } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("records a quiet no-release update-check state for GitHub 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    const { send } = await setupWorker();

    const response = await send({ type: "checkForUpdates", force: true });

    expect(response).toMatchObject({
      ok: true,
      data: {
        installedVersion: "1.0.0",
        status: "no-release",
        error: "GitHub 仓库还没有 latest release。"
      }
    });
  });

  it("falls back to the bundled GitHub API mirror when the primary API is rate-limited", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("rate limit", { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ tag_name: "v1.1.0", html_url: "https://github.com/LeUKi/linuxdo-friends/releases/tag/v1.1.0" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    const { send, localStorage } = await setupWorker();

    const response = await send({ type: "checkForUpdates", force: true });

    expect(response).toMatchObject({
      ok: true,
      data: {
        installedVersion: "1.0.0",
        latestVersion: "1.1.0",
        status: "update-available"
      }
    });
    expect(fetchImpl).toHaveBeenNthCalledWith(1, "https://api.github.com/repos/LeUKi/linuxdo-friends/releases/latest", expect.any(Object));
    expect(fetchImpl).toHaveBeenNthCalledWith(2, "https://github-api.lafish.workers.dev/repos/LeUKi/linuxdo-friends/releases/latest", expect.any(Object));
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsUpdateCheck: {
        latestVersion: "1.1.0",
        status: "update-available"
      }
    });
  });

  it("records update-check failures as diagnostics instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad gateway", { status: 502 })));
    const { send } = await setupWorker();

    const response = await send({ type: "checkForUpdates", force: true });

    expect(response).toMatchObject({
      ok: true,
      data: {
        installedVersion: "1.0.0",
        status: "error",
        error: "GitHub Release 检查失败：HTTP 502"
      }
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("configures the browser action to open the side panel instead of a popup", async () => {
    const { sidePanel } = await setupWorker();

    expect(sidePanel.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
  });

  it("opens the side panel for the sender tab", async () => {
    const { send, sidePanel } = await setupWorker();

    const response = await send({ type: "openSidePanel" }, { tab: { id: 123, windowId: 7 } as chrome.tabs.Tab });

    expect(response).toMatchObject({ ok: true, data: { message: "已打开插件侧栏。" } });
    expect(sidePanel.open).toHaveBeenCalledWith({ tabId: 123 });
  });

  it("opens the side panel synchronously without waiting for startup migration", async () => {
    let releaseRead!: () => void;
    const heldRead = new Promise<void>((resolve) => { releaseRead = resolve; });
    const { send, sidePanel } = await setupWorker({ configureLocalStorage(storage) {
      const originalGet = storage.get.bind(storage);
      vi.spyOn(storage, "get").mockImplementation(async (key) => {
        if (key === "linuxdoFriendsState") await heldRead;
        return originalGet(key);
      });
    } });
    const response = send({ type: "openSidePanel" }, { tab: { id: 123 } as chrome.tabs.Tab });
    try {
      expect(sidePanel.open).toHaveBeenCalledWith({ tabId: 123 });
    } finally { releaseRead(); }
    expect(await response).toMatchObject({ ok: true });
  });

  it("opens the side panel despite failed migration and uses the sender window without tab lookup", async () => {
    const { send, sidePanel, tabs } = await setupWorker({ initialState: { ...defaultAppState, dredgeRules: [{ schemaVersion: 99 }] } });
    const response = send({ type: "openSidePanel" }, { tab: { windowId: 7 } as chrome.tabs.Tab });
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 7 });
    expect(await response).toMatchObject({ ok: true });
    expect(tabs.query).not.toHaveBeenCalled();
  });

  it("does not query a side panel target when no sender tab or window exists", async () => {
    const { send, sidePanel, tabs } = await setupWorker();
    expect(await send({ type: "openSidePanel" })).toMatchObject({ ok: false, error: expect.stringContaining("工具栏") });
    expect(tabs.query).not.toHaveBeenCalled();
    expect(sidePanel.open).not.toHaveBeenCalled();
  });

  it("translates side panel user gesture errors into an actionable message", async () => {
    const { send, sidePanel } = await setupWorker();
    sidePanel.open.mockRejectedValueOnce(new Error("`sidePanel.open()` may only be called in response to a user gesture."));
    expect(await send({ type: "openSidePanel" }, { tab: { id: 123 } as chrome.tabs.Tab })).toMatchObject({
      ok: false,
      error: "浏览器未收到有效的点击操作，请再次点击打开侧栏，或使用浏览器工具栏中的佬朋友按钮。"
    });
  });

  it("opens the Firefox sidebar from the browser action and reports a rejected page launcher", async () => {
    const { send, sidebarAction, triggerActionClick } = await setupWorker({
      firefoxDataPermissions: [],
      includeSidePanel: false
    });

    triggerActionClick();
    await Promise.resolve();
    sidebarAction.open.mockRejectedValueOnce(new Error("sidebarAction.open requires a user action"));
    const response = await send({ type: "openSidePanel" }, { tab: { id: 123, url: "https://linux.do/" } as chrome.tabs.Tab });

    expect(response).toEqual({
      ok: false,
      error: "当前 Firefox 无法从页面打开插件侧栏，请使用浏览器工具栏按钮或侧栏菜单打开佬朋友。"
    });
    expect(sidebarAction.open).toHaveBeenCalledTimes(2);
  });

  it("blocks Firefox update checks after data consent is revoked", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { send } = await setupWorker({ firefoxDataPermissions: [] });

    const response = await send({ type: "checkForUpdates", force: true });

    expect(response).toMatchObject({ ok: true, data: { status: "permission-required" } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("blocks Firefox Telegram and cloud requests after data consent is revoked", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { send, windows } = await setupWorker({
      firefoxDataPermissions: [],
      initialState: {
        ...defaultAppState,
        settings: { ...defaultAppState.settings, telegramBotToken: "bot-token", telegramChatId: "chat-id" }
      }
    });

    const telegram = await send({ type: "testTelegramNotification", credentials: { kind: "saved" } });
    const cloud = await send({ type: "bindCloudSave" });

    expect(telegram).toMatchObject({ ok: false, error: expect.stringContaining("Firefox 数据权限") });
    expect(cloud).toMatchObject({ ok: false, error: expect.stringContaining("Firefox 数据权限") });
    expect(fetch).not.toHaveBeenCalled();
    expect(windows.create).not.toHaveBeenCalled();
  });

  it("brokers session storage only for linux.do content scripts", async () => {
    const { send, sessionStorage } = await setupWorker();

    const sender = { tab: { id: 123, url: "https://linux.do/t/1" } as chrome.tabs.Tab };
    expect(await send({ type: "sessionStorageSet", values: { shared: 1 } }, sender)).toMatchObject({ ok: true });
    expect(await send({ type: "sessionStorageGet", keys: "shared" }, sender)).toEqual({ ok: true, data: { shared: 1 } });
    expect(sessionStorage.dump()).toMatchObject({ shared: 1 });
    expect(await send({ type: "sessionStorageGet", keys: "shared" }, {})).toMatchObject({ ok: false, error: expect.stringContaining("来源不正确") });
  });

  it("broadcasts session storage changes to linux.do content scripts", async () => {
    const tabs = {
      query: vi.fn(async () => [{ id: 123, url: "https://linux.do/" } as chrome.tabs.Tab]),
      sendMessage: vi.fn(async () => undefined)
    };
    const worker = await setupWorker({ tabs });

    await worker.triggerStorageChange({ shared: { oldValue: 1, newValue: 2 } }, "session");

    expect(tabs.sendMessage).toHaveBeenCalledWith(123, {
      type: "sessionStorageChanged",
      changes: { shared: { oldValue: 1, newValue: 2 } }
    });
  });

  it("opens a new extension options page when no existing options tab is available", async () => {
    const { send, runtime, tabs } = await setupWorker();

    const response = await send({ type: "openOptionsPage" });

    expect(response).toMatchObject({ ok: true, data: { message: "已打开配置页。" } });
    expect(runtime.openOptionsPage).not.toHaveBeenCalled();
    expect(tabs.query).toHaveBeenCalledWith({ currentWindow: true });
    expect(tabs.query).toHaveBeenCalledWith({});
    expect(tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://linuxdo-friends/src/options/index.html",
      active: true
    });
  });

  it("opens a new extension options page at a specific section hash when no options tab exists", async () => {
    const { send, runtime, tabs } = await setupWorker();

    const response = await send({ type: "openOptionsPage", hash: "#cloud-backup" });

    expect(response).toMatchObject({ ok: true, data: { message: "已打开配置页。" } });
    expect(runtime.openOptionsPage).not.toHaveBeenCalled();
    expect(tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://linuxdo-friends/src/options/index.html#cloud-backup",
      active: true
    });
  });

  it("opens Lao Finds settings when a Lao Finds browser notification is clicked", async () => {
    const { tabs, triggerNotificationClick } = await setupWorker();

    triggerNotificationClick("linuxdoFriends.laoFinds.123");
    for (let index = 0; index < 6; index += 1) await Promise.resolve();

    expect(tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://linuxdo-friends/src/options/index.html#lao-finds",
      active: true
    });
  });

  it("reuses the current-window options tab before checking other windows", async () => {
    const { send, tabs, windows } = await setupWorker({
      tabs: {
        query: vi.fn(async (queryInfo: chrome.tabs.QueryInfo) =>
          queryInfo.currentWindow
            ? [{ id: 123, windowId: 7, url: "chrome-extension://linuxdo-friends/src/options/index.html#basic" } as chrome.tabs.Tab]
            : [{ id: 456, windowId: 9, url: "chrome-extension://linuxdo-friends/src/options/index.html#data" } as chrome.tabs.Tab]
        ),
        sendMessage: vi.fn(),
        update: vi.fn(async () => ({ id: 123 } as chrome.tabs.Tab)),
        create: vi.fn()
      }
    });

    const response = await send({ type: "openOptionsPage", hash: "#lao-finds" });

    expect(response).toMatchObject({ ok: true, data: { message: "已打开配置页。" } });
    expect(tabs.query).toHaveBeenCalledTimes(1);
    expect(tabs.query).toHaveBeenCalledWith({ currentWindow: true });
    expect(tabs.update).toHaveBeenCalledWith(123, {
      url: "chrome-extension://linuxdo-friends/src/options/index.html#lao-finds",
      active: true
    });
    expect(windows.update).toHaveBeenCalledWith(7, { focused: true });
    expect(tabs.create).not.toHaveBeenCalled();
  });

  it("reuses an options tab from another window when the current window has none", async () => {
    const { send, tabs, windows } = await setupWorker({
      tabs: {
        query: vi.fn(async (queryInfo: chrome.tabs.QueryInfo) =>
          queryInfo.currentWindow
            ? [{ id: 111, windowId: 7, url: "https://linux.do/latest" } as chrome.tabs.Tab]
            : [
                { id: 222, windowId: 8, url: "https://linux.do/t/topic/1" } as chrome.tabs.Tab,
                { id: 333, windowId: 9, url: "chrome-extension://linuxdo-friends/src/options/index.html#data" } as chrome.tabs.Tab
              ]
        ),
        sendMessage: vi.fn(),
        update: vi.fn(async () => ({ id: 333 } as chrome.tabs.Tab)),
        create: vi.fn()
      }
    });

    const response = await send({ type: "openOptionsPage", hash: "#cloud-backup" });

    expect(response).toMatchObject({ ok: true, data: { message: "已打开配置页。" } });
    expect(tabs.query).toHaveBeenCalledWith({ currentWindow: true });
    expect(tabs.query).toHaveBeenCalledWith({});
    expect(tabs.update).toHaveBeenCalledWith(333, {
      url: "chrome-extension://linuxdo-friends/src/options/index.html#cloud-backup",
      active: true
    });
    expect(windows.update).toHaveBeenCalledWith(9, { focused: true });
    expect(tabs.create).not.toHaveBeenCalled();
  });

  it("routes activity links through the active linux.do page script", async () => {
    const { send, tabs } = await setupWorker({
      tabs: {
        query: vi.fn(async () => [{ id: 123, url: "https://linux.do/latest" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(async () => ({ ok: true, url: "https://linux.do/t/topic/1/2" })),
        create: vi.fn(),
        update: vi.fn()
      }
    });

    const response = await send({ type: "openActivityLink", url: "https://linux.do/t/topic/1/2" });

    expect(response).toMatchObject({ ok: true, data: { tabId: 123, openedNewTab: false } });
    expect(tabs.sendMessage).toHaveBeenCalledWith(123, { type: "linuxdoFriends.navigateInPage", url: "https://linux.do/t/topic/1/2" });
    expect(tabs.update).not.toHaveBeenCalled();
    expect(tabs.create).not.toHaveBeenCalled();
  });

  it("updates the active linux.do tab when page-script navigation is unavailable", async () => {
    const { send, tabs } = await setupWorker({
      tabs: {
        query: vi.fn(async () => [{ id: 123, url: "https://linux.do/latest" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(async () => ({ ok: false, reason: "unavailable", error: "missing" })),
        create: vi.fn(),
        update: vi.fn(async () => ({ id: 123, url: "https://linux.do/t/topic/1/2" }) as chrome.tabs.Tab)
      }
    });

    const response = await send({ type: "openActivityLink", url: "https://linux.do/t/topic/1/2" });

    expect(response).toMatchObject({ ok: true, data: { tabId: 123, openedNewTab: false } });
    expect(tabs.update).toHaveBeenCalledWith(123, { url: "https://linux.do/t/topic/1/2" });
    expect(tabs.create).not.toHaveBeenCalled();
  });

  it("opens activity links in a new tab when the active tab is outside linux.do", async () => {
    const { send, tabs } = await setupWorker({
      tabs: {
        query: vi.fn(async () => [{ id: 456, url: "https://example.com/" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(),
        create: vi.fn(async () => ({ id: 789, url: "https://linux.do/t/topic/1/2" }) as chrome.tabs.Tab),
        update: vi.fn()
      }
    });

    const response = await send({ type: "openActivityLink", url: "https://linux.do/t/topic/1/2" });

    expect(response).toMatchObject({ ok: true, data: { tabId: 789, openedNewTab: true } });
    expect(tabs.sendMessage).not.toHaveBeenCalled();
    expect(tabs.update).not.toHaveBeenCalled();
    expect(tabs.create).toHaveBeenCalledWith({ url: "https://linux.do/t/topic/1/2", active: true });
  });

  it("keeps session storage restricted because content scripts use the background broker", async () => {
    const { sessionStorage } = await setupWorker();

    expect(sessionStorage.setAccessLevel).not.toHaveBeenCalled();
  });

  it("restricts local storage to trusted contexts when Chrome exposes the API", async () => {
    const { localStorage } = await setupWorker();

    expect(localStorage.setAccessLevel).toHaveBeenCalledWith({ accessLevel: "TRUSTED_CONTEXTS" });
  });

  it("broadcasts only emoji directory and image progress changes to all linux.do pages", async () => {
    const worker = await setupWorker({ tabs: {
      query: vi.fn(async () => [
        { id: 1, url: "https://linux.do/latest" }, { id: 2, url: "https://linux.do/t/topic/1" },
        { id: 3, url: "https://example.com/" }, { url: "https://linux.do/" }
      ] as chrome.tabs.Tab[]),
      sendMessage: vi.fn(async () => undefined)
    } });
    const changes = {
      [EMOJI_CATALOG_STORAGE_KEY]: { newValue: { schemaVersion: 1, entries: [{ name: "hugs", group: "custom" }] } },
      [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: { ...defaultEmojiImageProgress(), revision: 1, cacheEpoch: 2 } }
    };
    await worker.triggerStorageChange({ ...changes, linuxdoFriendsState: { newValue: { private: "app-data" } }, [CLOUD_AUTH_STORAGE_KEY]: { newValue: { token: "secret" } } }, "local");
    expect(worker.tabs.sendMessage).toHaveBeenCalledTimes(2);
    for (const id of [1, 2]) expect(worker.tabs.sendMessage).toHaveBeenCalledWith(id, { type: "emojiResourcesChanged", changes });
    expect(worker.localStorage.setAccessLevel.mock.calls).toEqual([[{ accessLevel: "TRUSTED_CONTEXTS" }]]);
  });

  it("does not send unrelated local data through the emoji event bridge", async () => {
    const worker = await setupWorker({ tabs: { query: vi.fn(async () => [{ id: 1, url: "https://linux.do/" } as chrome.tabs.Tab]), sendMessage: vi.fn() } });
    await worker.triggerStorageChange({ linuxdoFriendsState: { newValue: { token: "private" } }, [CLOUD_AUTH_STORAGE_KEY]: { newValue: "secret" } }, "local");
    await worker.triggerStorageChange({ [EMOJI_CATALOG_STORAGE_KEY]: { newValue: { schemaVersion: 1, entries: [] } } }, "sync");
    expect(worker.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it("keeps a reset behind an earlier emoji event when the first tab query is slow", async () => {
    const tabs = [{ id: 1, url: "https://linux.do/" } as chrome.tabs.Tab];
    let releaseQuery!: (tabs: chrome.tabs.Tab[]) => void;
    const query = vi.fn().mockImplementationOnce(() => new Promise<chrome.tabs.Tab[]>((resolve) => { releaseQuery = resolve; })).mockResolvedValue(tabs);
    const worker = await setupWorker({ tabs: { query, sendMessage: vi.fn(async () => undefined) } });
    const oldCatalog = { schemaVersion: 1, entries: [{ name: "hugs", group: "custom", url: "https://linux.do/hugs.png?v=15" }] };
    const earlier = { [EMOJI_CATALOG_STORAGE_KEY]: { newValue: oldCatalog } };
    const reset = { [EMOJI_CATALOG_STORAGE_KEY]: { oldValue: oldCatalog }, [EMOJI_IMAGE_PROGRESS_KEY]: { oldValue: defaultEmojiImageProgress() } };
    await worker.triggerStorageChange(earlier, "local");
    await worker.triggerStorageChange(reset, "local");
    expect(query).toHaveBeenCalledTimes(1);
    expect(worker.tabs.sendMessage).not.toHaveBeenCalled();
    releaseQuery(tabs);
    await flushAsync();
    expect(query).toHaveBeenCalledTimes(2);
    expect(worker.tabs.sendMessage.mock.calls).toEqual([
      [1, { type: "emojiResourcesChanged", changes: earlier }],
      [1, { type: "emojiResourcesChanged", changes: reset }]
    ]);
  });

  it("continues ordered emoji broadcasts after a deferred tab query rejects", async () => {
    let rejectQuery!: (error: Error) => void;
    const query = vi.fn().mockImplementationOnce(() => new Promise<chrome.tabs.Tab[]>((_resolve, reject) => { rejectQuery = reject; }))
      .mockResolvedValue([{ id: 1, url: "https://linux.do/" } as chrome.tabs.Tab]);
    const worker = await setupWorker({ tabs: { query, sendMessage: vi.fn(async () => undefined) } });
    const earlier = { [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: { ...defaultEmojiImageProgress(), cacheEpoch: 4 } } };
    const cleared = { [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: { ...defaultEmojiImageProgress(), cacheEpoch: 5, clearedEpoch: 5 } } };
    await worker.triggerStorageChange(earlier, "local");
    await worker.triggerStorageChange(cleared, "local");
    expect(query).toHaveBeenCalledTimes(1);
    rejectQuery(new Error("browser window closed"));
    await flushAsync();
    expect(worker.tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(1, { type: "emojiResourcesChanged", changes: cleared });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("forwards cache-clear and full-reset emoji events without leaking removed private data", async () => {
    const worker = await setupWorker({ tabs: { query: vi.fn(async () => [{ id: 1, url: "https://linux.do/" } as chrome.tabs.Tab]), sendMessage: vi.fn() } });
    expect(await worker.send({ type: "clearEmojiImageCache" })).toMatchObject({ ok: true });
    const cleared = worker.localStorage.dump()[EMOJI_IMAGE_PROGRESS_KEY];
    await worker.triggerStorageChange({ [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: cleared } }, "local");
    await flushAsync();
    expect(worker.tabs.sendMessage).toHaveBeenLastCalledWith(1, { type: "emojiResourcesChanged", changes: { [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: cleared } } });
    const oldCatalog = worker.localStorage.dump()[EMOJI_CATALOG_STORAGE_KEY];
    expect(await worker.send({ type: "resetExtension" })).toMatchObject({ ok: true });
    await worker.triggerStorageChange({ [EMOJI_CATALOG_STORAGE_KEY]: { oldValue: oldCatalog }, [CLOUD_AUTH_STORAGE_KEY]: { oldValue: { token: "removed-secret" } } }, "local");
    await flushAsync();
    expect(worker.tabs.sendMessage).toHaveBeenLastCalledWith(1, { type: "emojiResourcesChanged", changes: { [EMOJI_CATALOG_STORAGE_KEY]: { oldValue: oldCatalog } } });
    const resetProgress = worker.localStorage.dump()[EMOJI_IMAGE_PROGRESS_KEY];
    await worker.triggerStorageChange({ [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: resetProgress } }, "local");
    await flushAsync();
    expect(worker.tabs.sendMessage).toHaveBeenLastCalledWith(1, { type: "emojiResourcesChanged", changes: { [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: resetProgress } } });
  });

  it("persists page script status snapshots to session storage on heartbeat", async () => {
    const { send, sessionStorage } = await setupWorker();

    await send(
      {
        type: "linuxdoFriends.pageHeartbeat",
        url: "https://linux.do/",
        title: "linux.do",
        status: "ready",
        hasLauncher: true
      },
      { tab: { id: 123, windowId: 7, url: "https://linux.do/", active: true } as chrome.tabs.Tab }
    );

    expect(sessionStorage.dump()).toMatchObject({
      [PAGE_SCRIPT_STATUS_STORAGE_KEY]: expect.objectContaining({
        status: "connected",
        connectedCount: 1,
        selectedTabId: 123
      })
    });
  });

  it("keeps starting when session storage access-level API is missing", async () => {
    const { sidePanel } = await setupWorker({ includeSessionAccessLevel: false });

    expect(sidePanel.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
  });

  it("starts cloud save browser-code login without returning a token", async () => {
    const { send, localStorage, windows } = await setupWorker();

    const response = await send({ type: "bindCloudSave" });

    const [popupOptions] = windows.create.mock.calls[0] as unknown as [{ url: string; type: string; width: number; height: number }];
    const url = new URL(popupOptions.url);
    expect(url.origin).toBe("https://linuxdo-cloud-save.lafish.workers.dev");
    expect(url.pathname).toBe("/auth/start");
    expect(url.searchParams.get("app")).toBe("linuxdo-friends");
    expect(url.searchParams.get("flow")).toBe("browser_code");
    expect(url.searchParams.get("challenge")).toBeTruthy();
    expect(popupOptions).toMatchObject({
      type: "popup",
      width: 520,
      height: 720
    });
    expect(response).toMatchObject({
      ok: true,
      data: {
        binding: { bound: false },
        message: "已打开 linuxdo-cloud-save 登录窗口。",
        authWindowId: 77
      }
    });
    expect(localStorage.dump()).toMatchObject({ linuxdoFriendsCloudAuthVerifier: expect.any(String) });
    expect(localStorage.dump()).toMatchObject({ linuxdoFriendsCloudAuthWindowId: 77 });
    expect(JSON.stringify(response)).not.toContain("secret-token");
  });

  it("exchanges browser-code completion code and persists cloud auth", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => cloudExchangeResponse()));
    const { send, localStorage, windows } = await setupWorker({
      initialCloudVerifier: "verifier-1"
    });

    const response = await sendCloudExchangeCode(send, "code-1");

    expect(fetch).toHaveBeenCalledWith("https://linuxdo-cloud-save.lafish.workers.dev/auth/exchange", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ app: "linuxdo-friends", code: "code-1", verifier: "verifier-1" })
    });
    expect(response).toMatchObject({
      ok: true,
      data: {
        binding: { bound: true, linuxDoId: "42", tokenKind: "jwt", tokenType: "Bearer" },
        message: "已绑定 linuxdo-cloud-save。"
      }
    });
    expect(JSON.stringify(response)).not.toContain("secret-token");
    expect(localStorage.dump()).toMatchObject({
      [CLOUD_AUTH_STORAGE_KEY]: { token: "secret-token", linuxDoId: "42" }
    });
    expect(localStorage.dump()).not.toHaveProperty("linuxdoFriendsCloudAuthVerifier");
    expect(localStorage.dump()).not.toHaveProperty("linuxdoFriendsCloudAuthWindowId");
    expect(windows.remove).toHaveBeenCalledWith(77);
  });

  it("rejects invalid exchange payloads without persisting token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        cloudExchangeResponse({
          app: "wrong",
          token: "secret-token",
          token_type: "Bearer",
          token_kind: "jwt",
          linux_do_id: "42"
        })
      )
    );
    const { send, localStorage } = await setupWorker({
      initialCloudVerifier: "verifier-1"
    });

    const response = await sendCloudExchangeCode(send, "code-1");

    expect(response).toMatchObject({ ok: false, error: "云存档登录来源不正确。" });
    expect(localStorage.dump()).not.toHaveProperty(CLOUD_AUTH_STORAGE_KEY);
    expect(localStorage.dump()).not.toHaveProperty("linuxdoFriendsCloudAuthVerifier");
    expect(JSON.stringify(response)).not.toContain("secret-token");
  });

  it("returns unbound cloud status without fetching", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { send } = await setupWorker();

    const response = await send({ type: "getCloudConfigStatus" });

    expect(response).toEqual({
      ok: true,
      data: {
        binding: { bound: false },
        status: { state: "unchecked" },
        message: "尚未绑定 linuxdo-cloud-save。"
      }
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns local-only cloud archive state without fetching", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const state = {
      ...addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      requestStats: {
        total: 7,
        byFamily: { activity: 7 },
        days: {
          "2026-07-02": {
            date: "2026-07-02",
            total: 7,
            hours: { "09": 7 },
            byFamily: { activity: 7 }
          }
        }
      }
    };
    const { send } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });

    const response = await send({ type: "getCloudArchiveLocalState" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        binding: { bound: true, linuxDoId: "42" },
        archiveState: "different"
      }
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(JSON.stringify(response)).not.toContain("secret-token");
  });

  it("returns same local cloud archive state when the stored digest matches current migratable config", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const state = {
      ...addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      requestStats: requestStatsFixture(7)
    };
    const digest = await createConfigFingerprintForTest(state);
    const { send } = await setupWorker({
      initialState: state,
      initialCloudAuth: { ...cloudAuthFixture(), lastConfigDigest: digest, lastConfigSyncedAt: "2026-06-29T00:02:00.000Z" }
    });

    const response = await send({ type: "getCloudArchiveLocalState" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        binding: {
          bound: true,
          linuxDoId: "42",
          lastConfigDigest: digest,
          lastConfigSyncedAt: "2026-06-29T00:02:00.000Z"
        },
        archiveState: "same",
        syncedAt: "2026-06-29T00:02:00.000Z"
      }
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.stringify(response)).not.toContain("secret-token");
  });

  it("keeps the local archive tag stable for request stats and local runtime-only changes", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const base = addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const digest = await createConfigFingerprintForTest(base);
    const state = {
      ...base,
      laoFindsStartedAt: "2026-06-29T00:00:00.000Z",
      requestStats: requestStatsFixture(99),
      settings: {
        ...base.settings,
        timedActivityRefreshEnabled: true,
        requestStatsAutoSyncEnabled: true
      }
    };
    const { send } = await setupWorker({
      initialState: state,
      initialCloudAuth: { ...cloudAuthFixture(), lastConfigDigest: digest, lastConfigSyncedAt: "2026-06-29T00:02:00.000Z" }
    });

    const response = await send({ type: "getCloudArchiveLocalState" });

    expect(response).toMatchObject({
      ok: true,
      data: { archiveState: "same", syncedAt: "2026-06-29T00:02:00.000Z" }
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads cloud config status without mutating stored state", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => configSlotResponse({ friends: { neo: minimalFriend("neo") } })));
    const state = addFriendFromProfile(defaultAppState, { username: "local", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send, localStorage } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });

    const response = await send({ type: "getCloudConfigStatus" });

    expect(fetch).toHaveBeenCalledWith("https://linuxdo-cloud-save.lafish.workers.dev/api/apps/linuxdo-friends/slots/config", {
      method: "GET",
      headers: { Accept: "application/json", Authorization: "Bearer secret-token" }
    });
    expect(response).toMatchObject({
      ok: true,
      data: {
        binding: { bound: true, linuxDoId: "42" },
        status: { state: "remote_config", friendCount: 1 },
        message: "云端配置：1 位佬朋友。"
      }
    });
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: { friends: { local: { username: "local" } } },
      [CLOUD_AUTH_STORAGE_KEY]: { token: "secret-token", linuxDoId: "42" }
    });
    expect(localStorage.dump()[CLOUD_AUTH_STORAGE_KEY]).not.toHaveProperty("lastStatus");
  });

  it("backs up migratable config to the cloud config slot", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    const state = {
      ...addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      laoFindsStartedAt: "2026-06-29T00:00:00.000Z",
      requestStats: requestStatsFixture(7),
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: true,
        timedActivityRefreshScopeMode: "all" as const,
        timedActivityRefreshIntervalMinutes: 240,
        requestStatsAutoSyncEnabled: true
      }
    };
    const { send } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });

    const response = await send({ type: "backupCloudConfig" });

    expect(response).toMatchObject({
      ok: true,
      data: { status: { state: "remote_config", friendCount: 1 }, archiveState: "same", message: "已备份 1 位佬朋友到云端。" }
    });
    const [url, request] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://linuxdo-cloud-save.lafish.workers.dev/api/apps/linuxdo-friends/slots/config");
    expect(request.method).toBe("PUT");
    expect(request.headers).toEqual({ Accept: "application/json", Authorization: "Bearer secret-token", "Content-Type": "application/json" });
    const body = JSON.parse(String(request.body));
    expect(body).toMatchObject({ schemaVersion: 3, source: "linuxdo-friends", friends: { neo: { username: "neo" } }, requestStats: { total: 7 } });
    expect(body).not.toHaveProperty("currentAccount");
    expect(body).not.toHaveProperty("laoFindsStartedAt");
    expect(body.settings).toMatchObject({
      timedActivityRefreshScopeMode: "all",
      timedActivityRefreshIntervalMinutes: 240
    });
    expect(body.settings).not.toHaveProperty("timedActivityRefreshEnabled");
    expect(body.settings).not.toHaveProperty("requestStatsAutoSyncEnabled");
    expect(JSON.stringify(body)).not.toContain("secret-token");
    expect(JSON.stringify(response)).not.toContain("secret-token");
  });

  it("persists the current config digest after a successful cloud backup", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    const state = {
      ...addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      requestStats: requestStatsFixture(11)
    };
    const expectedDigest = await createConfigFingerprintForTest(state);
    const { send, localStorage } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });

    const response = await send({ type: "backupCloudConfig" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        archiveState: "same",
        binding: {
          bound: true,
          lastConfigDigest: expectedDigest,
          lastConfigSyncedAt: expect.any(String),
          lastRequestStatsSyncedAt: expect.any(String),
          lastRequestStatsTotal: 11
        }
      }
    });
    expect(localStorage.dump()[CLOUD_AUTH_STORAGE_KEY]).toMatchObject({
      token: "secret-token",
      lastConfigDigest: expectedDigest,
      lastConfigSyncedAt: expect.any(String),
      lastRequestStatsSyncedAt: expect.any(String),
      lastRequestStatsTotal: 11
    });
    expect(JSON.stringify(response)).not.toContain("secret-token");
    expect(JSON.stringify(response)).not.toContain("Neo");
    expect(JSON.stringify(response)).not.toContain("\"friends\":");
    expect(JSON.stringify(response)).not.toContain("\"neo\"");
  });

  it("redacts raw cloud request errors from backup responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("request failed Authorization: Bearer secret-token token=secret-token");
      })
    );
    const state = addFriendFromProfile(defaultAppState, { username: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });

    const response = await send({ type: "backupCloudConfig" });

    expect(response).toMatchObject({
      ok: false,
      error: "request failed Authorization: Bearer <redacted> token=<redacted>"
    });
    expect(JSON.stringify(response)).not.toContain("secret-token");
  });

  it("redacts raw exchange errors from cloud bind responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("failed https://example.com/auth/complete/browser_code?code=secret-code Authorization: Bearer secret-token verifier=verifier-1");
      })
    );
    const { send } = await setupWorker({ initialCloudVerifier: "verifier-1" });

    const response = await sendCloudExchangeCode(send, "secret-code");

    expect(response).toMatchObject({ ok: false, error: "failed [redacted-url] Authorization: Bearer <redacted> verifier=<redacted>" });
    expect(JSON.stringify(response)).not.toContain("secret-token");
    expect(JSON.stringify(response)).not.toContain("secret-code");
    expect(JSON.stringify(response)).not.toContain("verifier-1");
  });

  it("rejects cloud exchange messages outside the cloud-save complete page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => cloudExchangeResponse()));
    const { send, localStorage } = await setupWorker({ initialCloudVerifier: "verifier-1" });

    const emptySenderResponse = await send({ type: "cloudSaveExchangeCode", code: "code-1" });
    const linuxDoSenderResponse = await send(
      { type: "cloudSaveExchangeCode", code: "code-1" },
      { url: "https://linux.do/latest" }
    );

    expect(emptySenderResponse).toMatchObject({ ok: false, error: "云存档登录完成消息来源不正确。" });
    expect(linuxDoSenderResponse).toMatchObject({ ok: false, error: "云存档登录完成消息来源不正确。" });
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.dump()).not.toHaveProperty(CLOUD_AUTH_STORAGE_KEY);
    expect(localStorage.dump()).toMatchObject({ linuxdoFriendsCloudAuthVerifier: "verifier-1" });
  });

  it("restores cloud config through existing import semantics and preserves cloud binding", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        configSlotResponse({
          friends: { neo: minimalFriend("neo") },
          laoFindsStartedAt: "2026-06-30T00:00:00.000Z",
          settings: {
            refreshIntervalMinutes: 90,
            timedActivityRefreshEnabled: true,
            requestStatsAutoSyncEnabled: true
          },
          requestStats: requestStatsFixture(13)
        })
      )
    );
    const state = {
      ...addFriendFromProfile(defaultAppState, { username: "old", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      laoFindsStartedAt: "2026-06-29T00:00:00.000Z",
      currentAccount: { username: "lafish", verifiedAt: "2026-06-28T00:00:00.000Z", source: "latest_header" as const }
    };
    const { send, localStorage, sessionStorage } = await setupWorker({
      initialState: state,
      initialCloudAuth: cloudAuthFixture(),
      initialSession: { [SITE_DATA_PROGRESS_STORAGE_KEY]: { taskId: "old" } }
    });

    const response = await send({ type: "restoreCloudConfig" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        state: {
          friends: { neo: { username: "neo" } },
          laoFindsStartedAt: "2026-06-29T00:00:00.000Z",
          requestStats: { total: 13 },
          settings: { refreshIntervalMinutes: 90, timedActivityRefreshEnabled: false, requestStatsAutoSyncEnabled: false },
          lastSync: { message: "已导入 1 位佬朋友配置。" }
        },
        binding: { bound: true, linuxDoId: "42", lastRestoreAt: expect.any(String), lastRequestStatsSyncedAt: expect.any(String), lastRequestStatsTotal: 13 },
        archiveState: "same",
        status: { state: "remote_config", friendCount: 1 }
      }
    });
    expect(localStorage.dump()[CLOUD_AUTH_STORAGE_KEY]).toMatchObject({
      lastConfigDigest: await createConfigFingerprintForTest((response as { ok: true; data: { state: AppState } }).data.state),
      lastConfigSyncedAt: expect.any(String)
    });
    expect((localStorage.dump().linuxdoFriendsState as typeof defaultAppState).friends.old).toBeUndefined();
    expect((localStorage.dump().linuxdoFriendsState as typeof defaultAppState).currentAccount).toBeUndefined();
    expect(localStorage.dump()).toMatchObject({ [CLOUD_AUTH_STORAGE_KEY]: { token: "secret-token", linuxDoId: "42" } });
    expect(sessionStorage.dump()).not.toHaveProperty(SITE_DATA_PROGRESS_STORAGE_KEY);
    expect(JSON.stringify(response)).not.toContain("secret-token");
  });

  it("does not mutate AppState when remote cloud config is invalid", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ bad: true }), { status: 200 })));
    const state = addFriendFromProfile(defaultAppState, { username: "old", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send, localStorage } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });

    const response = await send({ type: "restoreCloudConfig" });

    expect(response).toMatchObject({ ok: false, error: "配置文件版本不支持。" });
    expect(localStorage.dump()).toMatchObject({ linuxdoFriendsState: { friends: { old: { username: "old" } } } });
  });

  it("reports a missing cloud config slot without treating the envelope as an unsupported version", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ found: false, app: "linuxdo-friends", slot: "config", data: null, version: 0, updatedAt: null }), { status: 200 }))
    );
    const state = addFriendFromProfile(defaultAppState, { username: "old", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send, localStorage } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });

    const response = await send({ type: "restoreCloudConfig" });

    expect(response).toMatchObject({ ok: false, error: "云端还没有配置备份。" });
    expect(localStorage.dump()).toMatchObject({ linuxdoFriendsState: { friends: { old: { username: "old" } } } });
  });

  it("reports unauthorized cloud status with a safe rebind message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("unauthorized secret-token", { status: 401 })));
    const { send } = await setupWorker({ initialCloudAuth: cloudAuthFixture() });

    const response = await send({ type: "getCloudConfigStatus" });

    expect(response).toMatchObject({
      ok: true,
      data: { status: { state: "unauthorized", message: "云存档授权已失效，请重新绑定。" } }
    });
    expect(JSON.stringify(response)).not.toContain("secret-token");
  });

  it("reports malformed cloud status as invalid config", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not-json", { status: 200 })));
    const { send, localStorage } = await setupWorker({ initialCloudAuth: cloudAuthFixture() });

    const response = await send({ type: "getCloudConfigStatus" });

    expect(response).toMatchObject({
      ok: true,
      data: { status: { state: "invalid_config", message: "云端配置不是有效的 JSON 对象。" } }
    });
    expect(localStorage.dump()[CLOUD_AUTH_STORAGE_KEY]).not.toHaveProperty("lastStatus");
  });

  it("clears cloud binding separately from local config", async () => {
    const state = addFriendFromProfile(defaultAppState, { username: "old", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send, localStorage, alarms } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });
    await flushAsync();
    alarms.clear.mockClear();

    const response = await send({ type: "clearCloudBinding" });

    expect(response).toEqual({ ok: true, data: { binding: { bound: false }, message: "已断开云存档绑定。" } });
    expect(localStorage.dump()).not.toHaveProperty(CLOUD_AUTH_STORAGE_KEY);
    expect(localStorage.dump()).toMatchObject({ linuxdoFriendsState: { friends: { old: { username: "old" } } } });
    expect(alarms.clear).toHaveBeenCalledWith("linuxdoFriends.requestStatsAutoSync");
  });

  it("creates the request stats daily sync alarm when enabled and cloud-bound", async () => {
    const boundWorker = await setupWorker({ initialCloudAuth: cloudAuthFixture() });
    await flushAsync();
    boundWorker.alarms.create.mockClear();
    boundWorker.alarms.clear.mockClear();

    await boundWorker.send({ type: "updateSettings", settings: { requestStatsAutoSyncEnabled: true } });

    expect(boundWorker.alarms.create).toHaveBeenCalledWith("linuxdoFriends.requestStatsAutoSync", {
      delayInMinutes: 1,
      periodInMinutes: 24 * 60
    });
  });

  it("recreates the request stats daily sync alarm on service-worker startup", async () => {
    const state = {
      ...defaultAppState,
      settings: { ...defaultAppState.settings, requestStatsAutoSyncEnabled: true }
    };
    const worker = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });
    await flushAsync();
    worker.alarms.create.mockClear();

    await worker.triggerStartup();

    expect(worker.alarms.create).toHaveBeenCalledWith("linuxdoFriends.requestStatsAutoSync", {
      delayInMinutes: 1,
      periodInMinutes: 24 * 60
    });
  });

  it("clears the request stats daily sync alarm when enabled while unbound", async () => {
    const unboundWorker = await setupWorker();
    await flushAsync();
    unboundWorker.alarms.create.mockClear();
    unboundWorker.alarms.clear.mockClear();

    await unboundWorker.send({ type: "updateSettings", settings: { requestStatsAutoSyncEnabled: true } });

    expect(unboundWorker.alarms.create).not.toHaveBeenCalled();
    expect(unboundWorker.alarms.clear).toHaveBeenCalledWith("linuxdoFriends.requestStatsAutoSync");
  });

  it("clears the request stats daily sync alarm when disabled", async () => {
    const state = {
      ...defaultAppState,
      settings: { ...defaultAppState.settings, requestStatsAutoSyncEnabled: true }
    };
    const boundWorker = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });
    await flushAsync();

    boundWorker.alarms.create.mockClear();
    boundWorker.alarms.clear.mockClear();
    await boundWorker.send({ type: "updateSettings", settings: { requestStatsAutoSyncEnabled: false } });

    expect(boundWorker.alarms.clear).toHaveBeenCalledWith("linuxdoFriends.requestStatsAutoSync");
  });

  it("auto-syncs request stats to the cloud config slot at most once per local day without restoring", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    const state = {
      ...defaultAppState,
      requestStats: requestStatsFixture(17),
      settings: { ...defaultAppState.settings, requestStatsAutoSyncEnabled: true }
    };
    const { triggerAlarm, localStorage } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });
    await flushAsync();
    fetchImpl.mockClear();

    await triggerAlarm("linuxdoFriends.requestStatsAutoSync");
    await waitForCloudAuth(localStorage, (auth) => typeof auth.lastRequestStatsSyncedAt === "string");
    await triggerAlarm("linuxdoFriends.requestStatsAutoSync");
    await flushAsync();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, request] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://linuxdo-cloud-save.lafish.workers.dev/api/apps/linuxdo-friends/slots/config");
    expect(request.method).toBe("PUT");
    const body = JSON.parse(String(request.body));
    expect(body).toMatchObject({ requestStats: { total: 17 } });
    expect(body.settings).not.toHaveProperty("requestStatsAutoSyncEnabled");
    expect(localStorage.dump()[CLOUD_AUTH_STORAGE_KEY]).toMatchObject({
      lastRequestStatsSyncedAt: expect.any(String),
      lastRequestStatsTotal: 17,
      lastConfigDigest: expect.any(String)
    });
    expect(String(request.body)).not.toContain("secret-token");
  });

  it("stores redacted request stats auto-sync failure metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("request failed Authorization: Bearer secret-token token=secret-token");
      })
    );
    const state = {
      ...defaultAppState,
      requestStats: requestStatsFixture(3),
      settings: { ...defaultAppState.settings, requestStatsAutoSyncEnabled: true }
    };
    const { triggerAlarm, localStorage } = await setupWorker({ initialState: state, initialCloudAuth: cloudAuthFixture() });
    await flushAsync();

    await triggerAlarm("linuxdoFriends.requestStatsAutoSync");
    const storedAuth = await waitForCloudAuth(localStorage, (auth) => Boolean(auth.lastRequestStatsAutoSyncError));

    expect(storedAuth).toMatchObject({
      lastRequestStatsAutoSyncError: {
        state: "network_error",
        message: "request failed Authorization: Bearer <redacted> token=<redacted>"
      }
    });
    expect(JSON.stringify(storedAuth.lastRequestStatsAutoSyncError)).not.toContain("secret-token");
  });

  it("adds a friend directly from a valid profile response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => profileResponse("Neil", "Neo")));
    const { send } = await setupWorker();

    const response = await send({ type: "addFriendByProfile", username: "Neil" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        friends: { neil: { username: "neil" } },
        friendProfiles: { neil: { username: "neil", name: "Neo" } },
        lastSync: { ok: true, source: "direct_fetch" }
      }
    });
    expect(fetch).toHaveBeenCalledWith("https://linux.do/u/neil.json", expect.any(Object));
  });

  it("invalidates stale no-rule timed session state when profile add creates a timed target", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => profileResponse("Neil", "Neo")));
    const { send, sessionStorage } = await setupWorker({
      initialState: {
        ...defaultAppState,
        settings: {
          ...defaultAppState.settings,
          timedActivityRefreshEnabled: false,
          timedActivityRefreshScopeMode: "rules"
        },
        dredgeRules: [
          {
            schemaVersion: 3,
            id: "rule-neil",
            name: "Neil",
            enabled: true,
            mode: "allow",
            usernames: ["neil"],
            kinds: ["topic"],
            expression: null,
            createdAt: "2026-06-28T00:00:00.000Z",
            updatedAt: "2026-06-28T00:00:00.000Z"
          }
        ]
      },
      initialSession: {
        [TIMED_ACTIVITY_SESSION_STORAGE_KEY]: {
          noTargetAt: "2026-06-30T00:00:00.000Z",
          noTargetMessage: "没有启用规则",
          nextDueAt: "2026-06-30T02:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }
      }
    });

    const response = await send({ type: "addFriendByProfile", username: "Neil" });

    expect(response).toMatchObject({
      ok: true,
      data: { friends: { neil: { username: "neil" } }, lastSync: { ok: true, source: "direct_fetch" } }
    });
    const timedSession = sessionStorage.dump()[TIMED_ACTIVITY_SESSION_STORAGE_KEY] as Record<string, unknown>;
    expect(timedSession).not.toHaveProperty("noTargetAt");
    expect(timedSession).not.toHaveProperty("noTargetMessage");
  });

  it("adds a known user locally without fetching a profile", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { send } = await setupWorker();

    const response = await send({
      type: "addFriendFromKnownUser",
      user: { username: "Neil", name: "Neo", avatarUrl: "https://linux.do/avatar.png" }
    });

    expect(response).toMatchObject({
      ok: true,
      data: {
        friends: { neil: { username: "neil" } },
        friendProfiles: { neil: { username: "neil", name: "Neo", avatarUrl: "https://linux.do/avatar.png" } }
      }
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("looks up a profile without adding a friend", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => profileResponse("Neil", "Neo")));
    const { send } = await setupWorker();

    const response = await send({ type: "lookupFriendProfile", username: "Neil" });
    const state = await send({ type: "getState" });

    expect(response).toMatchObject({
      ok: true,
      data: { username: "neil", name: "Neo" }
    });
    expect(state).toMatchObject({
      ok: true,
      data: { friends: {}, friendProfiles: {} }
    });
    expect(fetch).toHaveBeenCalledWith("https://linux.do/u/neil.json", expect.any(Object));
  });

  it("reports a missing profile lookup without adding a friend", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("missing", { status: 404 })));
    const { send } = await setupWorker();

    const response = await send({ type: "lookupFriendProfile", username: "ghost" });
    const state = await send({ type: "getState" });

    expect(response).toMatchObject({
      ok: false,
      error: "用户不存在或公开资料不可用。",
      reason: "invalid_response"
    });
    expect(state).toMatchObject({
      ok: true,
      data: { friends: {}, friendProfiles: {} }
    });
  });

  it("does not add a friend when profile validation fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ user: { name: "No username" } }), { status: 200 })));
    const { send } = await setupWorker();

    const response = await send({ type: "addFriendByProfile", username: "ghost" });

    expect(response).toMatchObject({
      ok: true,
      data: { friends: {}, friendProfiles: {}, lastSync: { ok: false, reason: "invalid_response" } }
    });
  });

  it("falls back to an existing linux.do tab when direct profile add hits a challenge", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => challengeResponse()));
    const { send, tabs } = await setupWorker({
      tabs: {
        query: vi.fn(async () => [{ id: 321, url: "https://linux.do/latest" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          profile: {
            username: "neil",
            name: "Neo",
            refreshedAt: "2026-06-28T00:00:00.000Z"
          }
        }))
      }
    });

    const response = await send({ type: "addFriendByProfile", username: "Neil" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        friends: { neil: { username: "neil" } },
        friendProfiles: { neil: { name: "Neo" } },
        lastSync: { ok: true, source: "existing_tab" }
      }
    });
    expect(tabs.sendMessage).toHaveBeenCalledWith(321, { type: "linuxdoFriends.extractProfile", username: "Neil" });
  });

  it("identifies the current account without syncing the following list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => challengeResponse()));
    const { send, tabs } = await setupWorker({
      tabs: {
        query: vi.fn(async () => [{ id: 123, url: "https://linux.do/t/topic/1" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(async () => ({ ok: true, username: "lafish" }))
      }
    });

    const response = await send({ type: "identifyCurrentAccount" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        currentAccount: { username: "lafish" },
        followedUsers: {},
        lastSync: { ok: true, source: "existing_tab", message: "已识别 @lafish。" }
      }
    });
    expect(tabs.sendMessage).toHaveBeenCalledWith(123, { type: "linuxdoFriends.extractCurrentAccount" });
    expect(tabs.sendMessage).not.toHaveBeenCalledWith(123, { type: "linuxdoFriends.extractFollowing" });
  });

  it("falls back to an existing linux.do tab when direct follow sync hits a challenge", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => challengeResponse()));
    const { send, tabs } = await setupWorker({
      tabs: {
        query: vi.fn(async () => [{ id: 123, url: "https://linux.do/t/topic/1" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          username: "lafish",
          users: [{ username: "Neil", name: "Neil", avatarUrl: "https://linux.do/avatar.png" }]
        }))
      }
    });

    const response = await send({ type: "syncFollowedUsers" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        currentAccount: { username: "lafish" },
        followedUsers: { neil: { username: "neil", source: "sync" } },
        lastSync: { ok: true, source: "existing_tab" }
      }
    });
    expect(tabs.query).toHaveBeenCalledWith({ url: "https://linux.do/*" });
    expect(tabs.sendMessage).toHaveBeenCalledWith(123, { type: "linuxdoFriends.extractFollowing" });
  });

  it("caches known linux.do avatars through an existing tab", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1, height: 1, close() {} })));
    const state = addFriendFromProfile(defaultAppState, {
      username: "Neil",
      avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    const { send, tabs, localStorage, waitForAvatars } = await setupWorker({
      realAvatars: true,
      initialState: state,
      tabs: {
        query: vi.fn(async () => [{ id: 123, url: "https://linux.do/t/topic/1" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          username: "neil",
          sourceUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png",
          dataUrl: "data:image/png;base64,YWJj",
          contentType: "image/png",
          byteLength: 3
        }))
      }
    });

    const response = await send({ type: "cacheAvatars", usernames: ["Neil"] });
    expect(response).toMatchObject({ ok: true });
    await waitForAvatars();
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: {
        avatarCache: {
          neil: {
            sourceUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png",
            dataUrl: "data:image/png;base64,YWJj"
          }
        }
      }
    });
    expect(tabs.sendMessage).toHaveBeenCalledWith(123, {
      type: "linuxdoFriends.extractAvatar",
      requestId: expect.any(String),
      username: "neil",
      avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png"
    });
  });

  it("does not lose concurrent avatar updates when a profile refresh commits", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1, height: 1, close() {} })));
    const sourceUrl = "https://linux.do/user_avatar/linux.do/neil/48/1.png";
    const profile = createPendingJsonFetch({ user: { username: "neil", name: "New name", avatar_template: sourceUrl } });
    vi.stubGlobal("fetch", profile.fetchImpl);
    const initialState = addFriendFromProfile(defaultAppState, { username: "neil", name: "Old name", avatarUrl: sourceUrl, refreshedAt: "2026-01-01T00:00:00Z" });
    const worker = await setupWorker({ realAvatars: true, initialState, tabs: {
      query: vi.fn(async () => [{ id: 123, url: "https://linux.do/latest" }]),
      sendMessage: vi.fn(async () => ({ ok: true, username: "neil", sourceUrl, dataUrl: "data:image/png;base64,YWJj", contentType: "image/png", byteLength: 3, requestCount: 1 }))
    } });
    const refresh = worker.send({ type: "refreshFriendProfiles" });
    await vi.waitFor(() => expect(profile.fetchImpl).toHaveBeenCalled());
    await worker.send({ type: "cacheAvatars" }); await worker.waitForAvatars();
    profile.release(); await refresh; await worker.waitForAvatars();
    const result = worker.localStorage.dump().linuxdoFriendsState as AppState;
    expect(result.friendProfiles.neil.name).toBe("New name");
    expect(result.avatarCache.neil.sourceUrl).toBe(sourceUrl);
    expect(result.requestStats).toMatchObject({ total: 2, byFamily: { avatar: 1, profile: 1 } });
    expect(worker.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === "linuxdoFriends.extractAvatar")).toHaveLength(1);
  });

  it("keeps the newest profile while discarding an old URL response and then fills the new URL", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1, height: 1, close() {} })));
    const oldUrl = "https://linux.do/user_avatar/linux.do/neil/48/1.png";
    const newUrl = `${oldUrl}?v=2`;
    const initialState = addFriendFromProfile(defaultAppState, { username: "neil", avatarUrl: oldUrl, refreshedAt: "2026-01-01T00:00:00Z" });
    let release!: (value: unknown) => void;
    const image = (sourceUrl: string) => ({ ok: true, username: "neil", sourceUrl, dataUrl: "data:image/png;base64,YWJj", contentType: "image/png", byteLength: 3, requestCount: 1 });
    const sendMessage = vi.fn((_id: number, command: { type: string; avatarUrl?: string }) => command.avatarUrl === oldUrl ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(image(newUrl)));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ user: { username: "neil", name: "New name", avatar_template: newUrl } }))));
    const worker = await setupWorker({ realAvatars: true, initialState, tabs: { query: vi.fn(async () => [{ id: 123, url: "https://linux.do/latest" }]), sendMessage } });
    await worker.send({ type: "cacheAvatars" });
    for (let i = 0; i < 100 && !release; i++) await Promise.resolve();
    expect(release).toBeTypeOf("function");
    await worker.send({ type: "refreshFriendProfiles" });
    release(image(oldUrl));
    await vi.advanceTimersByTimeAsync(2_000); await worker.waitForAvatars();
    const result = worker.localStorage.dump().linuxdoFriendsState as AppState;
    expect(result.friendProfiles.neil).toMatchObject({ name: "New name", avatarUrl: newUrl });
    expect(result.avatarCache.neil.sourceUrl).toBe(newUrl);
    expect(result.requestStats).toMatchObject({ total: 3, byFamily: { avatar: 2, profile: 1 } });
  });

  it("clears an in-flight avatar without letting its late result resurrect cleared data", async () => {
    const sourceUrl = "https://linux.do/user_avatar/linux.do/neil/48/1.png";
    let release!: (value: unknown) => void;
    const sendMessage = vi.fn((_id: number, message: { type: string }) => message.type === "linuxdoFriends.extractAvatar" ? new Promise((resolve) => { release = resolve; }) : Promise.resolve({ ok: true }));
    const initialState = addFriendFromProfile(defaultAppState, { username: "neil", avatarUrl: sourceUrl, refreshedAt: "2026-01-01T00:00:00Z" });
    const worker = await setupWorker({ realAvatars: true, initialState, tabs: { query: vi.fn(async () => [{ id: 123 }]), sendMessage } });
    await worker.send({ type: "cacheAvatars" });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    expect(await worker.send({ type: "clearCache" })).toMatchObject({ ok: true });
    release({ ok: true, username: "neil", sourceUrl, dataUrl: "data:image/png;base64,YWJj", contentType: "image/png", byteLength: 3 });
    await worker.waitForAvatars();
    expect(worker.localStorage.dump()).toMatchObject({ linuxdoFriendsState: { avatarCache: {}, friendProfiles: {}, friends: initialState.friends }, linuxdoFriendsAvatarFetch: { lastStartedAt: 0, retryAt: {} } });
    expect(sendMessage).toHaveBeenCalledWith(123, { type: "linuxdoFriends.cancelAvatarRequest", requestId: expect.any(String) });
  });

  it("records page script heartbeats and prefers the fresh ready tab for fallback requests", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => challengeResponse()));
    const { send, tabs } = await setupWorker({
      tabs: {
        query: vi.fn(async () => [{ id: 777, url: "https://linux.do/latest", active: true } as chrome.tabs.Tab]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          profile: {
            username: "neil",
            name: "Neo",
            refreshedAt: "2026-06-28T00:00:00.000Z"
          }
        }))
      }
    });

    await send(
      { type: "linuxdoFriends.pageHeartbeat", url: "https://linux.do/latest", title: "latest", status: "ready", hasLauncher: true },
      { tab: { id: 777, windowId: 9, url: "https://linux.do/latest", active: true } as chrome.tabs.Tab }
    );
    const status = await send({ type: "getPageScriptStatus" });
    const response = await send({ type: "addFriendByProfile", username: "Neil" });

    expect(status).toMatchObject({ ok: true, data: { status: "connected", connectedCount: 1, selectedTabId: 777 } });
    expect(response).toMatchObject({ ok: true, data: { lastSync: { ok: true, source: "existing_tab" } } });
    expect(tabs.sendMessage).toHaveBeenCalledWith(777, { type: "linuxdoFriends.extractProfile", username: "Neil" });
  });

  it("replaces a challenge heartbeat with ready state for the same tab", async () => {
    const { send } = await setupWorker();
    const sender = { tab: { id: 777, windowId: 9, url: "https://linux.do/", active: true } as chrome.tabs.Tab };

    await send(
      { type: "linuxdoFriends.pageHeartbeat", url: "https://linux.do/", title: "Just a moment...", status: "challenge", hasLauncher: false },
      sender
    );
    expect(await send({ type: "getPageScriptStatus" })).toMatchObject({
      ok: true,
      data: { status: "challenge", connectedCount: 0, heartbeats: [{ tabId: 777, status: "challenge" }] }
    });

    await send(
      { type: "linuxdoFriends.pageHeartbeat", url: "https://linux.do/", title: "LINUX DO", status: "ready", hasLauncher: true },
      sender
    );

    expect(await send({ type: "getPageScriptStatus" })).toMatchObject({
      ok: true,
      data: { status: "connected", connectedCount: 1, selectedTabId: 777, heartbeats: [{ tabId: 777, status: "ready" }] }
    });
  });

  it("repairs an existing linux.do tab by activating and reloading it", async () => {
    const { send, tabs, windows } = await setupWorker({
      tabs: {
        query: vi.fn(async () => [{ id: 123, windowId: 7, url: "https://linux.do/latest" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(),
        get: vi.fn(async () => ({ id: 123, windowId: 7, url: "https://linux.do/latest" }) as chrome.tabs.Tab),
        update: vi.fn(async () => ({ id: 123 } as chrome.tabs.Tab)),
        reload: vi.fn(async () => undefined),
        create: vi.fn()
      }
    });

    const response = await send({ type: "repairLinuxDoPageScript", tabId: 123 });

    expect(response).toMatchObject({ ok: true, data: { tabId: 123, openedNewTab: false } });
    expect(tabs.update).toHaveBeenCalledWith(123, { active: true });
    expect(tabs.reload).toHaveBeenCalledWith(123);
    expect(windows.update).toHaveBeenCalledWith(7, { focused: true });
  });

  it.each(["ready", "challenge"] as const)("probes the top frame and keeps a %s page without reloading", async (status) => {
    vi.stubGlobal("fetch", vi.fn());
    const { send, tabs, localStorage } = await setupWorker({ tabs: pageRepairTabs(pageProbe(status)) });
    await flushAsync();
    const stateBefore = localStorage.dump().linuxdoFriendsState;
    const response = await send({ type: "repairLinuxDoPageScript", tabId: 123 });
    expect(tabs.sendMessage).toHaveBeenCalledWith(123, { type: "linuxdoFriends.getPageStatus" }, { frameId: 0 });
    expect(tabs.reload).not.toHaveBeenCalled();
    expect(response).toMatchObject({ ok: true, data: { message: status === "ready" ? "页面已连接。" : "页面需要浏览器验证，请在当前页面完成后重试。" } });
    expect(await send({ type: "getPageScriptStatus" })).toMatchObject({ ok: true, data: { status: status === "ready" ? "connected" : "challenge" } });
    expect(localStorage.dump().linuxdoFriendsState).toEqual(stateBefore);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([undefined, { ok: true, page: { status: "ready" } }, pageProbe("ready", "https://example.com/")])("reloads once for an invalid page probe response %j", async (response) => {
    const { send, tabs } = await setupWorker({ tabs: pageRepairTabs(response) });
    expect(await send({ type: "repairLinuxDoPageScript", tabId: 123 })).toMatchObject({ ok: true, data: { message: "已刷新 linux.do 页面。" } });
    expect(tabs.reload).toHaveBeenCalledTimes(1);
  });

  it("reloads once when no content script receiver exists", async () => {
    const mockTabs = pageRepairTabs();
    mockTabs.sendMessage.mockRejectedValue(new Error("Receiving end does not exist"));
    const { send, tabs } = await setupWorker({ tabs: mockTabs });
    expect(await send({ type: "repairLinuxDoPageScript", tabId: 123 })).toMatchObject({ ok: true });
    expect(tabs.reload).toHaveBeenCalledTimes(1);
  });

  it("times out a probe after two seconds, coalesces repairs and ignores late replies", async () => {
    let resolveProbe!: (value: unknown) => void;
    const pendingProbe = new Promise((resolve) => { resolveProbe = resolve; });
    const { send, tabs } = await setupWorker({ tabs: pageRepairTabs(pendingProbe) });
    await flushAsync();
    vi.useFakeTimers();
    const first = send({ type: "repairLinuxDoPageScript", tabId: 123 });
    const second = send({ type: "repairLinuxDoPageScript", tabId: 123 });
    await vi.advanceTimersByTimeAsync(0);
    expect(tabs.sendMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(tabs.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await first).toEqual(await second);
    expect(tabs.reload).toHaveBeenCalledTimes(1);
    resolveProbe(pageProbe("ready"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await send({ type: "getPageScriptStatus" })).toMatchObject({ ok: true, data: { status: "missing" } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not reload or accept a probe after navigation to another page", async () => {
    let resolveProbe!: (value: unknown) => void;
    const pendingProbe = new Promise((resolve) => { resolveProbe = resolve; });
    const { send, tabs } = await setupWorker({ tabs: pageRepairTabs(pendingProbe) });
    const response = send({ type: "repairLinuxDoPageScript", tabId: 123 });
    await flushAsync();
    tabs.get.mockResolvedValue({ id: 123, url: "https://example.com/" });
    resolveProbe(pageProbe("ready"));
    expect(await response).toMatchObject({ ok: false, error: expect.stringContaining("变化") });
    expect(tabs.reload).not.toHaveBeenCalled();
    expect(await send({ type: "getPageScriptStatus" })).toMatchObject({ ok: true, data: { status: "missing" } });
  });

  it("does not accept a probe after same-URL document navigation", async () => {
    let resolveProbe!: (value: unknown) => void;
    const pendingProbe = new Promise((resolve) => { resolveProbe = resolve; });
    const { send, tabs, triggerTabUpdate } = await setupWorker({ tabs: pageRepairTabs(pendingProbe) });
    const response = send({ type: "repairLinuxDoPageScript", tabId: 123 });
    await flushAsync();
    triggerTabUpdate(123, { status: "loading" });
    resolveProbe(pageProbe("ready"));
    expect(await response).toMatchObject({ ok: false, error: expect.stringContaining("变化") });
    expect(tabs.reload).not.toHaveBeenCalled();
  });

  it("does not refresh a tab closed during its probe", async () => {
    let resolveProbe!: (value: unknown) => void;
    const pendingProbe = new Promise((resolve) => { resolveProbe = resolve; });
    const { send, tabs } = await setupWorker({ tabs: pageRepairTabs(pendingProbe) });
    const response = send({ type: "repairLinuxDoPageScript", tabId: 123 });
    await flushAsync();
    tabs.get.mockRejectedValue(new Error("No tab with id"));
    resolveProbe(undefined);
    expect(await response).toMatchObject({ ok: false, error: expect.stringContaining("关闭") });
    expect(tabs.reload).not.toHaveBeenCalled();
  });

  it("prefers a newer ready heartbeat over a delayed challenged probe", async () => {
    let resolveProbe!: (value: unknown) => void;
    const pendingProbe = new Promise((resolve) => { resolveProbe = resolve; });
    const { send, tabs } = await setupWorker({ tabs: pageRepairTabs(pendingProbe) });
    const response = send({ type: "repairLinuxDoPageScript", tabId: 123 });
    await flushAsync();
    await send({ type: "linuxdoFriends.pageHeartbeat", ...pageProbe("ready").page }, { tab: { id: 123, url: "https://linux.do/latest" } as chrome.tabs.Tab });
    resolveProbe(pageProbe("challenge"));
    expect(await response).toMatchObject({ ok: true, data: { message: "页面已连接。" } });
    expect(await send({ type: "getPageScriptStatus" })).toMatchObject({ ok: true, data: { status: "connected" } });
    expect(tabs.reload).not.toHaveBeenCalled();
  });

  it("reports reload failure without claiming to have refreshed", async () => {
    const mockTabs = pageRepairTabs();
    mockTabs.reload.mockRejectedValueOnce(new Error("reload blocked"));
    const { send } = await setupWorker({ tabs: mockTabs });
    expect(await send({ type: "repairLinuxDoPageScript", tabId: 123 })).toMatchObject({ ok: false, error: "已切换到 linux.do 页面，但刷新失败，请手动刷新页面后重试。" });
  });

  it("prefers the active linux.do tab over an older heartbeat during repair", async () => {
    const mockTabs = pageRepairTabs(pageProbe("ready"));
    mockTabs.query.mockImplementation(async (query) => query?.active ? [{ id: 123, windowId: 7, active: true, url: "https://linux.do/latest" }] : [{ id: 456, windowId: 7, active: false, url: "https://linux.do/latest" }]);
    const { send, tabs } = await setupWorker({ tabs: mockTabs });
    await send({ type: "linuxdoFriends.pageHeartbeat", ...pageProbe("challenge").page }, { tab: { id: 456, url: "https://linux.do/latest" } as chrome.tabs.Tab });
    await send({ type: "repairLinuxDoPageScript" });
    expect(tabs.sendMessage).toHaveBeenCalledWith(123, { type: "linuxdoFriends.getPageStatus" }, { frameId: 0 });
  });

  it("keeps one emoji page recovery available after a successful read-only probe", async () => {
    const { send, tabs } = await setupWorker({ tabs: pageRepairTabs(pageProbe("ready")), initialEmojiCatalog: {
      schemaVersion: 1, entries: [], waitingForPage: true, lastAttemptAt: new Date().toISOString(), nextRetryAt: new Date(Date.now() + 86400000).toISOString()
    } });
    await send({ type: "repairLinuxDoPageScript", tabId: 123 });
    expect(tabs.sendMessage).not.toHaveBeenCalledWith(123, { type: "linuxdoFriends.extractEmojis" });
    tabs.sendMessage.mockImplementation(async (_tabId, command) => command.type === "linuxdoFriends.extractEmojis" ? { ok: true, catalog: { custom: [] } } : pageProbe("ready"));
    const heartbeat = { type: "linuxdoFriends.pageHeartbeat", ...pageProbe("ready").page };
    const sender = { tab: { id: 123, url: "https://linux.do/latest" } as chrome.tabs.Tab };
    await send(heartbeat, sender);
    await send(heartbeat, sender);
    await flushAsync();
    expect(tabs.sendMessage.mock.calls.filter(([, command]) => command.type === "linuxdoFriends.extractEmojis")).toHaveLength(1);
  });

  it("opens or activates linux.do without inventing a challenge diagnosis", async () => {
    const { send, tabs } = await setupWorker({ tabs: pageRepairTabs() });
    expect(await send({ type: "openLinuxDoHome" })).toMatchObject({ ok: true, data: { message: "已切换到 linux.do 页面。" } });
    expect(tabs.sendMessage).not.toHaveBeenCalled();
    tabs.query.mockResolvedValue([]);
    tabs.create.mockResolvedValue({ id: 999 });
    expect(await send({ type: "openLinuxDoHome" })).toMatchObject({ ok: true, data: { message: "已打开 linux.do 首页。" } });
  });

  it("activates a chosen linux.do tab without reloading it", async () => {
    const { send, tabs, windows } = await setupWorker({
      tabs: {
        query: vi.fn(async () => []),
        sendMessage: vi.fn(),
        get: vi.fn(async () => ({ id: 123, windowId: 7, url: "https://linux.do/t/topic/1" }) as chrome.tabs.Tab),
        update: vi.fn(async () => ({ id: 123 } as chrome.tabs.Tab)),
        reload: vi.fn(async () => undefined),
        create: vi.fn()
      }
    });

    const response = await send({ type: "activateLinuxDoPageTab", tabId: 123 });

    expect(response).toMatchObject({ ok: true, data: { tabId: 123, openedNewTab: false, message: "已切换到 linux.do 页面。" } });
    expect(tabs.update).toHaveBeenCalledWith(123, { active: true });
    expect(windows.update).toHaveBeenCalledWith(7, { focused: true });
    expect(tabs.reload).not.toHaveBeenCalled();
    expect(tabs.create).not.toHaveBeenCalled();
  });

  it("marks the chosen active ready tab immediately after activate-only switching", async () => {
    const { send } = await setupWorker({
      tabs: {
        query: vi.fn(async () => []),
        sendMessage: vi.fn(),
        get: vi.fn(async (tabId: number) => ({ id: tabId, windowId: 7, url: `https://linux.do/t/topic/${tabId}` }) as chrome.tabs.Tab),
        update: vi.fn(async (tabId: number) => ({ id: tabId } as chrome.tabs.Tab)),
        reload: vi.fn(async () => undefined),
        create: vi.fn()
      }
    });
    await send(
      { type: "linuxdoFriends.pageHeartbeat", url: "https://linux.do/t/topic/123", title: "Ready 123", status: "ready", hasLauncher: true },
      { tab: { id: 123, windowId: 7, url: "https://linux.do/t/topic/123", active: false } as chrome.tabs.Tab }
    );
    await send(
      { type: "linuxdoFriends.pageHeartbeat", url: "https://linux.do/t/topic/456", title: "Ready 456", status: "ready", hasLauncher: true },
      { tab: { id: 456, windowId: 7, url: "https://linux.do/t/topic/456", active: true } as chrome.tabs.Tab }
    );

    await send({ type: "activateLinuxDoPageTab", tabId: 123 });
    const status = await send({ type: "getPageScriptStatus" });

    expect(status).toMatchObject({ ok: true, data: { status: "connected", connectedCount: 2, selectedTabId: 123 } });
  });

  it("rejects activate-only tab switching for non-linux.do tabs", async () => {
    const { send, tabs } = await setupWorker({
      tabs: {
        query: vi.fn(async () => []),
        sendMessage: vi.fn(),
        get: vi.fn(async () => ({ id: 123, windowId: 7, url: "https://example.com/" }) as chrome.tabs.Tab),
        update: vi.fn(async () => ({ id: 123 } as chrome.tabs.Tab)),
        reload: vi.fn(async () => undefined),
        create: vi.fn()
      }
    });

    const response = await send({ type: "activateLinuxDoPageTab", tabId: 123 });

    expect(response).toMatchObject({ ok: false, error: "只能切换到当前可用的 linux.do 页面。" });
    expect(tabs.update).not.toHaveBeenCalled();
    expect(tabs.reload).not.toHaveBeenCalled();
    expect(tabs.create).not.toHaveBeenCalled();
  });

  it("opens linux.do home from an explicit repair action when no page exists", async () => {
    const { send, tabs } = await setupWorker({
      tabs: {
        query: vi.fn(async () => []),
        sendMessage: vi.fn(),
        get: vi.fn(),
        update: vi.fn(),
        reload: vi.fn(),
        create: vi.fn(async () => ({ id: 999, url: "https://linux.do/" }) as chrome.tabs.Tab)
      }
    });

    const response = await send({ type: "openLinuxDoHome" });

    expect(response).toMatchObject({ ok: true, data: { tabId: 999, openedNewTab: true } });
    expect(tabs.create).toHaveBeenCalledWith({ url: "https://linux.do/", active: true });
  });

  it("falls back to an existing linux.do tab when direct profile refresh hits a challenge", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => challengeResponse()));
    const state = addFriendFromProfile(defaultAppState, { username: "neil", refreshedAt: "2026-06-27T00:00:00.000Z" });
    const { send, tabs } = await setupWorker({
      initialState: state,
      tabs: {
        query: vi.fn(async () => [{ id: 456, url: "https://linux.do/latest" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          profile: {
            username: "neil",
            name: "Neo",
            lastSeenAt: "2026-06-28T00:00:00.000Z",
            refreshedAt: "2026-06-28T00:01:00.000Z"
          }
        }))
      }
    });

    const response = await send({ type: "refreshFriendProfiles" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        friendProfiles: { neil: { name: "Neo", lastSeenAt: "2026-06-28T00:00:00.000Z" } },
        lastSync: { ok: true, source: "existing_tab" }
      }
    });
    expect(tabs.sendMessage).toHaveBeenCalledWith(456, { type: "linuxdoFriends.extractProfile", username: "neil" });
  });

  it("keeps profile progress available when broadcasting rejects because all extension pages are closed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => profileResponse("Neil", "Neo")));
    const state = addFriendFromProfile(defaultAppState, { username: "neil", refreshedAt: "2026-06-27T00:00:00.000Z" });
    const { send, runtime, sessionStorage } = await setupWorker({ initialState: state });
    runtime.sendMessage.mockRejectedValue(new Error("Could not establish connection. Receiving end does not exist."));

    const response = await send({ type: "refreshFriendProfiles" });
    await flushAsync();

    expect(response).toMatchObject({ ok: true, data: { friendProfiles: { neil: { name: "Neo" } } } });
    expect(runtime.sendMessage).toHaveBeenCalledWith({ type: "linuxdoFriends.siteDataProgress", progress: expect.objectContaining({ status: "success" }) });
    expect(sessionStorage.dump()[SITE_DATA_PROGRESS_STORAGE_KEY]).toMatchObject({ taskType: "profiles", status: "success", completed: 1 });
    expect(await send({ type: "getSiteDataProgress" })).toMatchObject({ ok: true, data: { taskType: "profiles", status: "success", completed: 1 } });
  });

  it("keeps page status available when broadcasting rejects because all extension pages are closed", async () => {
    const { send, runtime, sessionStorage } = await setupWorker();
    runtime.sendMessage.mockRejectedValue(new Error("Could not establish connection. Receiving end does not exist."));
    const sender = { tab: { id: 777, windowId: 9, url: "https://linux.do/latest", active: true } as chrome.tabs.Tab };

    await send({ type: "linuxdoFriends.pageHeartbeat", url: "https://linux.do/latest", title: "LINUX DO", status: "ready", hasLauncher: true }, sender);
    await flushAsync();

    expect(runtime.sendMessage).toHaveBeenCalledWith({ type: "linuxdoFriends.pageScriptStatus", status: expect.objectContaining({ status: "connected", selectedTabId: 777 }) });
    expect(sessionStorage.dump()[PAGE_SCRIPT_STATUS_STORAGE_KEY]).toMatchObject({ status: "connected", selectedTabId: 777 });
    expect(await send({ type: "getPageScriptStatus" })).toMatchObject({ ok: true, data: { status: "connected", connectedCount: 1, selectedTabId: 777 } });
  });

  it("exposes profile refresh progress with a profiles task type", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => profileResponse("Neil", "Neo")));
    const state = addFriendFromProfile(defaultAppState, { username: "neil", refreshedAt: "2026-06-27T00:00:00.000Z" });
    const { send, runtime, sessionStorage } = await setupWorker({ initialState: state });

    const response = await send({ type: "refreshFriendProfiles" });
    const progressResponse = await send({ type: "getSiteDataProgress" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        friendProfiles: { neil: { name: "Neo" } },
        lastSync: { ok: true, source: "direct_fetch" }
      }
    });
    expect(runtime.sendMessage).toHaveBeenCalledWith({
      type: "linuxdoFriends.siteDataProgress",
      progress: expect.objectContaining({ taskType: "profiles", status: "running", completed: 1, total: 1, currentLabel: "@neil" })
    });
    expect(sessionStorage.dump()).toMatchObject({
      [SITE_DATA_PROGRESS_STORAGE_KEY]: expect.objectContaining({ taskType: "profiles", status: "success", completed: 1, total: 1 })
    });
    expect(progressResponse).toMatchObject({
      ok: true,
      data: { taskType: "profiles", status: "success", completed: 1, total: 1, usernames: ["neil"] }
    });
  });

  it("falls back to an existing linux.do tab when direct activity refresh hits a challenge", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => challengeResponse()));
    const state: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "misaka7369", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      laoFindsStartedAt: "2026-06-26T00:00:00.000Z",
      dredgeRules: [
        dredgeRuleFixture({
          id: "rule-activity",
          name: "动态",
          username: "misaka7369",
          kind: "reply",
          expression: normalizeDredgeRule({ schemaVersion: 2, mode: "allow", kinds: ["reply"], patterns: ["动态"] }).cases[0].expression
        })
      ]
    };
    const { send, tabs } = await setupWorker({
      initialState: state,
      tabs: {
        query: vi.fn(async () => [{ id: 456, url: "https://linux.do/latest" } as chrome.tabs.Tab]),
        sendMessage: vi
          .fn()
          .mockResolvedValueOnce({
            ok: true,
            activity: {
              username: "misaka7369",
              refreshedAt: "2026-06-27T00:00:00.000Z",
              coarseStatus: "recently_active",
              lastPostAt: "2026-06-27T00:00:00.000Z",
              items: [
                {
                  id: "42",
                  username: "misaka7369",
                  kind: "reply",
                  source: "user_actions",
                  title: "动态",
                  occurredAt: "2026-06-27T00:00:00.000Z"
                }
              ]
            }
          })
          .mockResolvedValueOnce({
            ok: true,
            activity: {
              username: "misaka7369",
              refreshedAt: "2026-06-27T00:00:00.000Z",
              items: []
            }
          })
          .mockResolvedValueOnce({
            ok: true,
            activity: {
              username: "misaka7369",
              refreshedAt: "2026-06-27T00:00:00.000Z",
              items: []
            }
          })
          .mockResolvedValueOnce({
            ok: true,
            activity: {
              username: "misaka7369",
              refreshedAt: "2026-06-27T00:00:00.000Z",
              items: []
            }
          })
          .mockResolvedValueOnce({
            ok: true,
            activity: {
              username: "misaka7369",
              refreshedAt: "2026-06-27T00:00:00.000Z",
              items: []
            }
          })
      }
    });

    const response = await send({ type: "refreshFriendActivity" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        activity: { misaka7369: { items: [{ id: "42", title: "动态" }] } },
        laoFindsItems: { "42": { matchedRuleIds: ["rule-activity"] } },
        lastSync: { ok: true, source: "existing_tab" }
      }
    });
    expect(tabs.sendMessage).toHaveBeenCalledTimes(5);
    expect(tabs.sendMessage).toHaveBeenCalledWith(456, {
      type: "linuxdoFriends.extractActivity",
      requestId: expect.any(String),
      username: "misaka7369",
      step: { kind: "topic", path: "/user_actions.json?offset=0&username=misaka7369&filter=4" }
    });
    expect(tabs.sendMessage).toHaveBeenCalledWith(456, {
      type: "linuxdoFriends.extractActivity",
      requestId: expect.any(String),
      username: "misaka7369",
      step: { kind: "reply", path: "/user_actions.json?offset=0&username=misaka7369&filter=5" }
    });
    expect(tabs.sendMessage).toHaveBeenCalledWith(456, {
      type: "linuxdoFriends.extractActivity",
      requestId: expect.any(String),
      username: "misaka7369",
      step: { kind: "boost", path: "/discourse-boosts/users/misaka7369/boosts-given.json" }
    });
    expect(tabs.sendMessage).toHaveBeenCalledWith(456, {
      type: "linuxdoFriends.extractActivity",
      requestId: expect.any(String),
      username: "misaka7369",
      step: { kind: "reaction", path: "/discourse-reactions/posts/reactions.json?username=misaka7369" }
    });
    expect(tabs.sendMessage).toHaveBeenCalledWith(456, {
      type: "linuxdoFriends.extractActivity",
      requestId: expect.any(String),
      username: "misaka7369",
      step: { kind: "like", path: "/user_actions.json?offset=0&username=misaka7369&filter=1" }
    });
  });

  it("does not commit earlier friends when existing-tab activity refresh later fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => challengeResponse()));
    const withFirstFriend = addFriendFromProfile(defaultAppState, { username: "neil", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const state = {
      ...addFriendFromProfile(withFirstFriend, { username: "ada", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      activity: {
        neil: {
          username: "neil",
          refreshedAt: "2026-06-26T00:00:00.000Z",
          items: [{ id: "old", username: "neil", kind: "reply" as const, title: "old", isNew: true }]
        }
      },
      activityRefreshLedger: {
        "neil:reply": {
          scopeKey: "neil:reply",
          username: "neil",
          kind: "reply" as const,
          refreshedAt: "2026-06-26T00:00:00.000Z",
          source: "direct_fetch" as const,
          itemCount: 1
        }
      },
      activityWatermarks: {
        "neil:reply": {
          scopeKey: "neil:reply",
          username: "neil",
          kind: "reply" as const,
          latestOccurredAt: "2026-06-26T00:00:00.000Z",
          updatedAt: "2026-06-26T00:00:00.000Z",
          source: "direct_fetch" as const
        }
      }
    };
    const { send } = await setupWorker({
      initialState: state,
      tabs: {
        query: vi.fn(async () => [{ id: 456, url: "https://linux.do/latest" } as chrome.tabs.Tab]),
        sendMessage: vi
          .fn()
          .mockResolvedValueOnce({
            ok: true,
            activity: { username: "neil", refreshedAt: "2026-06-28T00:00:00.000Z", items: [] }
          })
          .mockResolvedValueOnce({
            ok: true,
            activity: { username: "neil", refreshedAt: "2026-06-28T00:00:00.000Z", items: [] }
          })
          .mockResolvedValueOnce({
            ok: true,
            activity: { username: "neil", refreshedAt: "2026-06-28T00:00:00.000Z", items: [] }
          })
          .mockResolvedValueOnce({ ok: false, reason: "challenge", error: "遇到浏览器验证页面，已停止请求。" })
      }
    });

    const response = await send({ type: "refreshFriendActivity" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        activity: state.activity,
        activityRefreshLedger: state.activityRefreshLedger,
        activityWatermarks: state.activityWatermarks,
        lastSync: { ok: false, source: "existing_tab", reason: "challenge" }
      }
    });
  });

  it("passes activity scope to direct refresh and exposes endpoint progress", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ boosts: [] }), { status: 200 })));
    const state: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "misaka7369", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      laoFindsStartedAt: "2026-06-27T00:00:00.000Z",
      dredgeRules: [
        dredgeRuleFixture({ id: "rule-boost", name: "Boost", username: "misaka7369", kind: "boost" })
      ]
    };
    const { send, runtime, sessionStorage } = await setupWorker({ initialState: state });

    const response = await send({ type: "refreshFriendActivity", scope: { kind: "boost", usernames: ["Misaka7369"] } });
    const progressResponse = await send({ type: "getSiteDataProgress" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        activityRefreshLedger: { "misaka7369:boost": { kind: "boost", source: "direct_fetch" } },
        laoFindsStartedAt: "2026-06-27T00:00:00.000Z",
        requestStats: { total: 1, byFamily: { activity: 1 } },
        lastSync: { ok: true, source: "direct_fetch" }
      }
    });
    expect(fetch).toHaveBeenCalledWith("https://linux.do/discourse-boosts/users/misaka7369/boosts-given.json", expect.any(Object));
    expect(runtime.sendMessage).toHaveBeenCalledWith({
      type: "linuxdoFriends.siteDataProgress",
      progress: expect.objectContaining({ taskType: "activity", status: "running", completed: 1, total: 1 })
    });
    expect(sessionStorage.dump()).toMatchObject({
      [SITE_DATA_PROGRESS_STORAGE_KEY]: expect.objectContaining({ taskType: "activity", status: "success", completed: 1, total: 1 })
    });
    expect(progressResponse).toMatchObject({
      ok: true,
      data: { taskType: "activity", status: "success", completed: 1, total: 1, scope: { kind: "boost", usernames: ["misaka7369"] } }
    });
  });

  it("preserves manual rule-derived run ownership in activity progress", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ topics: [] }), { status: 200 })));
    const state: AppState = {
      ...addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      laoFindsStartedAt: "2026-06-27T00:00:00.000Z",
      dredgeRules: [
        dredgeRuleFixture({ id: "rule-topic", name: "Topic", username: "neo", kind: "topic" })
      ]
    };
    const { send, runtime, sessionStorage } = await setupWorker({ initialState: state });

    await send({ type: "timedActivitySession", operation: "register", surfaceId: "test-panel" });
    const begun = await send({ type: "beginDredgeRun", surfaceId: "test-panel", trigger: "manual" }) as { ok: true; data: { runId: string } };
    expect(begun.ok).toBe(true);
    const timedRunId = begun.data.runId;

    const response = await send({
      type: "refreshFriendActivity",
      scope: { kind: "topic", usernames: ["neo"] },
      trigger: "manual",
      timedRunId
    });

    expect(response).toMatchObject({ ok: true, data: { lastSync: { ok: true, source: "direct_fetch" } } });
    expect(runtime.sendMessage).toHaveBeenCalledWith({
      type: "linuxdoFriends.siteDataProgress",
      progress: expect.objectContaining({
        taskType: "activity",
        status: "running",
        trigger: "manual",
        timedRunId
      })
    });
    expect(sessionStorage.dump()).toMatchObject({
      [SITE_DATA_PROGRESS_STORAGE_KEY]: expect.objectContaining({
        taskType: "activity",
        status: "success",
        trigger: "manual",
        timedRunId
      })
    });
  });

  it("records existing-tab avatar requests reported by the content script", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1, height: 1, close() {} })));
    const attemptedAt = new Date(2026, 6, 1, 23, 59).toISOString();
    const state = addFriendFromProfile(defaultAppState, {
      username: "neo",
      avatarUrl: "https://linux.do/user_avatar/linux.do/neo/48/1.png",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    const { send, localStorage, waitForAvatars } = await setupWorker({
      realAvatars: true,
      initialState: state,
      tabs: {
        query: vi.fn(async () => [{ id: 456, url: "https://linux.do/latest" } as chrome.tabs.Tab]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          username: "neo",
          sourceUrl: "https://linux.do/user_avatar/linux.do/neo/48/1.png",
          dataUrl: "data:image/png;base64,YWJj",
          contentType: "image/png",
          byteLength: 3,
          requestCount: 1,
          requestAttemptedAts: [attemptedAt]
        }))
      }
    });

    const response = await send({ type: "cacheAvatars", usernames: ["neo"] });
    expect(response).toMatchObject({ ok: true });
    await waitForAvatars();
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: {
        requestStats: {
          total: 1,
          byFamily: { avatar: 1 },
          days: {
            "2026-07-01": {
              total: 1,
              hours: { "23": 1 },
              byFamily: { avatar: 1 }
            }
          }
        },
        avatarCache: { neo: { byteLength: 3 } }
      }
    });
  });

  it("completes activity progress with zero total when every selected friend disallows dynamic activity", async () => {
    const state = updateFriend(
      addFriendFromProfile(defaultAppState, { username: "misaka7369", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      "misaka7369",
      { activityKinds: [] }
    );
    vi.stubGlobal("fetch", vi.fn());
    const { send, sessionStorage } = await setupWorker({ initialState: state });

    const response = await send({ type: "refreshFriendActivity", scope: { kind: "all", usernames: ["Misaka7369"] } });
    const progressResponse = await send({ type: "getSiteDataProgress" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        lastSync: { ok: true, source: "direct_fetch", message: "当前视奸范围没有可刷新的动态。" }
      }
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(sessionStorage.dump()).toMatchObject({
      [SITE_DATA_PROGRESS_STORAGE_KEY]: expect.objectContaining({ taskType: "activity", status: "success", completed: 0, total: 0 })
    });
    expect(progressResponse).toMatchObject({
      ok: true,
      data: { taskType: "activity", status: "success", completed: 0, total: 0 }
    });
  });

  it("does not start duplicate site-data requests while profile refresh is pending", async () => {
    const { fetchImpl, release } = createPendingChallengeFetch();
    vi.stubGlobal("fetch", fetchImpl);
    const state = addFriendFromProfile(defaultAppState, { username: "misaka7369", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send } = await setupWorker({ initialState: state });

    const first = send({ type: "refreshFriendProfiles" });
    await Promise.resolve();
    const second = await send({ type: "refreshFriendActivity" });
    release();
    await first;

    expect(second).toMatchObject({
      ok: true,
      data: { lastSync: { ok: false, source: "manual", message: "已有刷新正在进行。" } }
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("releases a stale site-data request slot before starting a later refresh", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-28T00:00:00.000Z"));
    let releaseFirstFetch: (response: Response) => void = () => undefined;
    const firstFetch = new Promise<Response>((resolve) => {
      releaseFirstFetch = resolve;
    });
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(firstFetch).mockResolvedValue(profileResponse("Misaka7369", "Misaka")));
    const state = addFriendFromProfile(defaultAppState, { username: "misaka7369", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send, sessionStorage } = await setupWorker({ initialState: state });

    const staleRefresh = send({ type: "refreshFriendProfiles" });
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 1);
    const laterRefresh = await send({ type: "refreshFriendProfiles" });
    releaseFirstFetch(profileResponse("Misaka7369", "Old"));
    await staleRefresh;

    expect(laterRefresh).toMatchObject({
      ok: true,
      data: {
        friendProfiles: { misaka7369: { name: "Misaka" } },
        lastSync: { ok: true, source: "direct_fetch" }
      }
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sessionStorage.dump()).toMatchObject({
      [SITE_DATA_PROGRESS_STORAGE_KEY]: expect.objectContaining({ status: "success", currentLabel: "@misaka7369" })
    });
    vi.useRealTimers();
  });

  it("does not start manual add while another site-data request is pending", async () => {
    const { fetchImpl, release } = createPendingChallengeFetch();
    vi.stubGlobal("fetch", fetchImpl);
    const state = addFriendFromProfile(defaultAppState, { username: "misaka7369", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send } = await setupWorker({ initialState: state });

    const first = send({ type: "refreshFriendActivity" });
    await Promise.resolve();
    const second = await send({ type: "addFriendByProfile", username: "neil" });
    release();
    await first;

    expect(second).toMatchObject({
      ok: true,
      data: {
        lastSync: { ok: false, source: "manual", message: "已有刷新正在进行。" }
      }
    });
    expect((second as { ok: true; data: typeof defaultAppState }).data.friends.neil).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not let an older refresh overwrite a later config import", async () => {
    let resolveFetch: (response: Response) => void = () => undefined;
    const pendingFetch = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal("fetch", vi.fn(() => pendingFetch));
    const oldState = addFriendFromProfile(defaultAppState, { username: "Old", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const importJson = JSON.stringify({
      schemaVersion: 1,
      source: "linuxdo-friends",
      exportedAt: "2026-06-28T00:00:00.000Z",
      friends: {
        neo: {
          username: "neo",
          note: "",
          groups: [],
          pinned: false,
          upgradedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      settings: { refreshIntervalMinutes: 90 }
    });
    const { send, localStorage, sessionStorage } = await setupWorker({ initialState: oldState });

    const refresh = send({ type: "refreshFriendProfiles" });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    const imported = await send({ type: "importConfig", json: importJson });
    resolveFetch(profileResponse("Old", "Old"));
    const refreshResult = await refresh;

    expect(imported).toMatchObject({ ok: true, data: { friends: { neo: { username: "neo" } } } });
    expect(refreshResult).toMatchObject({
      ok: true,
      data: {
        friends: { neo: { username: "neo" } },
        lastSync: { ok: false, message: "已导入配置，较早的刷新结果已丢弃。" }
      }
    });
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: {
        friends: { neo: { username: "neo" } },
        settings: { refreshIntervalMinutes: 90 }
      }
    });
    expect((localStorage.dump().linuxdoFriendsState as typeof defaultAppState).friends.old).toBeUndefined();
    expect(sessionStorage.dump()).not.toHaveProperty(SITE_DATA_PROGRESS_STORAGE_KEY);
  });

  it("does not let older profile lookup stats overwrite a later config import", async () => {
    let resolveFetch: (response: Response) => void = () => undefined;
    const pendingFetch = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal("fetch", vi.fn(() => pendingFetch));
    const oldState = addFriendFromProfile(defaultAppState, { username: "Old", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const importJson = JSON.stringify({
      schemaVersion: 1,
      source: "linuxdo-friends",
      exportedAt: "2026-06-28T00:00:00.000Z",
      friends: {
        neo: {
          username: "neo",
          note: "",
          groups: [],
          pinned: false,
          upgradedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      settings: { refreshIntervalMinutes: 90 }
    });
    const { send, localStorage } = await setupWorker({ initialState: oldState });

    const lookup = send({ type: "lookupFriendProfile", username: "old" });
    await Promise.resolve();
    const imported = await send({ type: "importConfig", json: importJson });
    resolveFetch(profileResponse("Old", "Old"));
    const lookupResult = await lookup;

    expect(imported).toMatchObject({ ok: true, data: { friends: { neo: { username: "neo" } } } });
    expect(lookupResult).toMatchObject({ ok: true, data: { username: "old", name: "Old" } });
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: {
        friends: { neo: { username: "neo" } },
        settings: { refreshIntervalMinutes: 90 },
        requestStats: { total: 0 }
      }
    });
    expect((localStorage.dump().linuxdoFriendsState as typeof defaultAppState).friends.old).toBeUndefined();
  });

  it("clears live site-data progress and releases the refresh slot after config import", async () => {
    let resolveFirstFetch: (response: Response) => void = () => undefined;
    const firstFetch = new Promise<Response>((resolve) => {
      resolveFirstFetch = resolve;
    });
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(firstFetch).mockResolvedValue(profileResponse("Neo", "Neo")));
    const oldState = addFriendFromProfile(defaultAppState, { username: "Old", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const importJson = JSON.stringify({
      schemaVersion: 1,
      source: "linuxdo-friends",
      exportedAt: "2026-06-28T00:00:00.000Z",
      friends: {
        neo: {
          username: "neo",
          note: "",
          groups: [],
          pinned: false,
          upgradedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      settings: { refreshIntervalMinutes: 90 }
    });
    const { send } = await setupWorker({ initialState: oldState });

    const staleRefresh = send({ type: "refreshFriendProfiles" });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await send({ type: "importConfig", json: importJson });
    const progressAfterImport = await send({ type: "getSiteDataProgress" });
    const newRefresh = await send({ type: "refreshFriendProfiles" });
    resolveFirstFetch(profileResponse("Old", "Old"));
    const staleResult = await staleRefresh;

    expect(progressAfterImport).toEqual({ ok: true, data: null });
    expect(newRefresh).toMatchObject({
      ok: true,
      data: {
        friendProfiles: { neo: { username: "neo", name: "Neo" } },
        lastSync: { ok: true, source: "direct_fetch" }
      }
    });
    expect(staleResult).toMatchObject({
      ok: true,
      data: {
        friends: { neo: { username: "neo" } },
        lastSync: { ok: false, message: "已导入配置，较早的刷新结果已丢弃。" }
      }
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not let an older local settings update overwrite a later config import", async () => {
    const oldState = addFriendFromProfile(defaultAppState, { username: "Old", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const importJson = JSON.stringify({
      schemaVersion: 1,
      source: "linuxdo-friends",
      exportedAt: "2026-06-28T00:00:00.000Z",
      friends: {
        neo: {
          username: "neo",
          note: "",
          groups: [],
          pinned: false,
          upgradedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      settings: { refreshIntervalMinutes: 90 }
    });
    const { send, localStorage } = await setupWorker({ initialState: oldState });

    const settingsUpdate = send({ type: "updateSettings", settings: { refreshIntervalMinutes: 60 } });
    const imported = await send({ type: "importConfig", json: importJson });
    const staleUpdate = await settingsUpdate;

    expect(imported).toMatchObject({ ok: true, data: { friends: { neo: { username: "neo" } }, settings: { refreshIntervalMinutes: 90 } } });
    expect(staleUpdate).toMatchObject({
      ok: true,
      data: {
        friends: { neo: { username: "neo" } },
        settings: { refreshIntervalMinutes: 90 },
        lastSync: { ok: false, message: "已导入配置，较早的本地修改结果已丢弃。" }
      }
    });
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: {
        friends: { neo: { username: "neo" } },
        settings: { refreshIntervalMinutes: 90 }
      }
    });
  });

  it("preserves already-refreshed profiles when existing-tab fallback later fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => challengeResponse()));
    const state = addFriendFromProfile(
      addFriendFromProfile(defaultAppState, { username: "neil", refreshedAt: "2026-06-27T00:00:00.000Z" }),
      { username: "ada", refreshedAt: "2026-06-27T00:00:00.000Z" }
    );
    const { send } = await setupWorker({
      initialState: state,
      tabs: {
        query: vi.fn(async () => [{ id: 789, url: "https://linux.do/latest" } as chrome.tabs.Tab]),
        sendMessage: vi
          .fn()
          .mockResolvedValueOnce({
            ok: true,
            profile: { username: "neil", name: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }
          })
          .mockResolvedValueOnce({ ok: false, reason: "challenge", error: "遇到浏览器验证页面，已停止请求。" })
      }
    });

    const response = await send({ type: "refreshFriendProfiles" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        friendProfiles: { neil: { name: "Neo" } },
        lastSync: { ok: false, source: "existing_tab", reason: "challenge" }
      }
    });
  });

  it("clears cached data while preserving friends, settings, and current account", async () => {
    const state = {
      ...addFriendFromProfile(defaultAppState, { username: "Neil", name: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      followedUsers: {
        neil: {
          username: "neil",
          source: "sync",
          followedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      activity: {
        neil: { username: "neil", refreshedAt: "2026-06-28T00:00:00.000Z", items: [] }
      },
      activityRefreshLedger: {
        "neil:topic": {
          scopeKey: "topic:neil",
          username: "neil",
          kind: "topic",
          refreshedAt: "2026-06-28T00:00:00.000Z",
          source: "direct_fetch",
          itemCount: 1
        }
      },
      activityWatermarks: {
        "neil:topic": {
          scopeKey: "topic:neil",
          username: "neil",
          kind: "topic",
          latestOccurredAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z",
          source: "direct_fetch"
        }
      },
      activityFeedWaterlineAt: "2026-06-28T00:00:00.000Z",
      avatarCache: {
        neil: {
          username: "neil",
          sourceUrl: "https://linux.do/avatar.png",
          dataUrl: "data:image/png;base64,abc",
          contentType: "image/png",
          byteLength: 3,
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      currentAccount: { username: "lafish", verifiedAt: "2026-06-28T00:00:00.000Z", source: "latest_header" as const },
      settings: { ...defaultAppState.settings, refreshIntervalMinutes: 60, openActivityLinksInPage: true }
    };
    const { send, sessionStorage } = await setupWorker({
      initialState: state,
      initialSession: { [SITE_DATA_PROGRESS_STORAGE_KEY]: { taskId: "old" } }
    });

    const response = await send({ type: "clearCache" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        friends: { neil: { username: "neil" } },
        followedUsers: {},
        friendProfiles: {},
        activity: {},
        activityRefreshLedger: {},
        activityWatermarks: {},
        avatarCache: {},
        currentAccount: { username: "lafish" },
        settings: { refreshIntervalMinutes: 60 },
        lastSync: { ok: true, message: "已清理缓存，佬朋友和设置已保留。" }
      }
    });
    expect(sessionStorage.dump()).not.toHaveProperty(SITE_DATA_PROGRESS_STORAGE_KEY);
  });

  it("exports only friends and settings config", async () => {
    const state = {
      ...addFriendFromProfile(defaultAppState, { username: "Neil", name: "Neo", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      followedUsers: {
        neil: {
          username: "neil",
          source: "sync",
          followedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      activity: { neil: { username: "neil", refreshedAt: "2026-06-28T00:00:00.000Z", items: [] } },
      avatarCache: {
        neil: {
          username: "neil",
          sourceUrl: "https://linux.do/avatar.png",
          dataUrl: "data:image/png;base64,abc",
          contentType: "image/png",
          byteLength: 3,
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      currentAccount: { username: "lafish", verifiedAt: "2026-06-28T00:00:00.000Z", source: "latest_header" as const },
      settings: { ...defaultAppState.settings, refreshIntervalMinutes: 60, openActivityLinksInPage: true }
    };
    const { send } = await setupWorker({ initialState: state });

    const response = await send({ type: "exportConfig" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        schemaVersion: 3,
        source: "linuxdo-friends",
        friends: { neil: { username: "neil" } },
        settings: {
          refreshIntervalMinutes: 60,
          openActivityLinksInPage: true
        }
      }
    });
    const exported = (response as { ok: true; data: Record<string, unknown> }).data;
    expect(exported).not.toHaveProperty("currentAccount");
    expect(exported).not.toHaveProperty("followedUsers");
    expect(exported).not.toHaveProperty("avatarCache");
    expect(exported).not.toHaveProperty("activity");
    expect((exported.settings as Record<string, unknown>)).not.toHaveProperty("timedActivityRefreshEnabled");
    expect((exported.settings as Record<string, unknown>)).not.toHaveProperty("requestStatsAutoSyncEnabled");
  });

  it("imports config with overwrite semantics and clears non-migratable state", async () => {
    const state = {
      ...addFriendFromProfile(defaultAppState, { username: "Old", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      followedUsers: {
        old: {
          username: "old",
          source: "sync",
          followedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      activity: { old: { username: "old", refreshedAt: "2026-06-28T00:00:00.000Z", items: [] } },
      laoFindsStartedAt: "2026-06-27T00:00:00.000Z",
      currentAccount: { username: "lafish", verifiedAt: "2026-06-28T00:00:00.000Z", source: "latest_header" as const },
      settings: {
        ...defaultAppState.settings,
        timedActivityRefreshEnabled: true,
        requestStatsAutoSyncEnabled: true
      }
    };
    const json = JSON.stringify({
      schemaVersion: 1,
      source: "linuxdo-friends",
      exportedAt: "2026-06-28T00:00:00.000Z",
      friends: {
        neo: {
          username: "neo",
          note: "NAS",
          groups: ["ops"],
          pinned: true,
          upgradedAt: "2026-06-28T00:00:00.000Z",
          updatedAt: "2026-06-28T00:00:00.000Z"
        }
      },
      laoFindsStartedAt: "2026-06-28T00:00:00.000Z",
      settings: { refreshIntervalMinutes: 90, timedActivityRefreshEnabled: true, requestStatsAutoSyncEnabled: true }
    });
    const { send, localStorage, sessionStorage } = await setupWorker({
      initialState: state,
      initialUpdateCheck: {
        installedVersion: "1.0.0",
        latestReleaseUrl: "https://github.com/LeUKi/linuxdo-friends/releases/latest",
        status: "up-to-date",
        latestVersion: "1.0.0",
        checkedAt: "2026-06-28T00:00:00.000Z",
        source: "github_release"
      },
      initialSession: {
        [SITE_DATA_PROGRESS_STORAGE_KEY]: { taskId: "old" },
        [PAGE_SCRIPT_STATUS_STORAGE_KEY]: { status: "connected" },
        "linuxdoFriendsUiScene.tab": "feed"
      }
    });

    const response = await send({ type: "importConfig", json });

    expect(response).toMatchObject({
      ok: true,
      data: {
        friends: { neo: { username: "neo", note: "NAS", groups: ["ops"], pinned: true } },
        settings: {
          refreshIntervalMinutes: 90,
          allowAutoRefresh: false,
          allowInactiveTabFallback: false,
          timedActivityRefreshEnabled: false,
          requestStatsAutoSyncEnabled: false
        },
        laoFindsStartedAt: "2026-06-27T00:00:00.000Z",
        followedUsers: {},
        friendProfiles: {},
        activity: {},
        avatarCache: {},
        lastSync: { ok: true, message: "已导入 1 位佬朋友配置。" }
      }
    });
    expect((response as { ok: true; data: typeof defaultAppState }).data.currentAccount).toBeUndefined();
    expect((localStorage.dump().linuxdoFriendsState as typeof defaultAppState).friends.old).toBeUndefined();
    expect(localStorage.dump()).not.toHaveProperty("linuxdoFriendsUpdateCheck");
    expect(sessionStorage.dump()).not.toHaveProperty(SITE_DATA_PROGRESS_STORAGE_KEY);
    expect(sessionStorage.dump()).not.toHaveProperty(PAGE_SCRIPT_STATUS_STORAGE_KEY);
    expect(sessionStorage.dump()).not.toHaveProperty("linuxdoFriendsUiScene.tab");
  });

  it("does not change state when config import validation fails", async () => {
    const state = addFriendFromProfile(defaultAppState, { username: "Old", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send, localStorage } = await setupWorker({ initialState: state });

    const response = await send({ type: "importConfig", json: "{" });

    expect(response).toMatchObject({ ok: false, error: "配置文件不是有效的 JSON。" });
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: {
        friends: { old: { username: "old" } }
      }
    });
  });

  it("does not change state when config import has invalid settings schema", async () => {
    const state = addFriendFromProfile(defaultAppState, { username: "Old", refreshedAt: "2026-06-28T00:00:00.000Z" });
    const { send, localStorage } = await setupWorker({ initialState: state });

    const response = await send({
      type: "importConfig",
      json: JSON.stringify({
        schemaVersion: 1,
        source: "linuxdo-friends",
        exportedAt: "2026-06-28T00:00:00.000Z",
        friends: {},
        settings: { refreshIntervalMinutes: "bad" }
      })
    });

    expect(response).toMatchObject({ ok: false, error: "配置文件的刷新间隔不正确。" });
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: {
        friends: { old: { username: "old" } }
      }
    });
  });

  it("fully resets local extension data and session state", async () => {
    const state = {
      ...addFriendFromProfile(defaultAppState, { username: "Neil", refreshedAt: "2026-06-28T00:00:00.000Z" }),
      currentAccount: { username: "lafish", verifiedAt: "2026-06-28T00:00:00.000Z", source: "latest_header" as const }
    };
    const { send, localStorage, sessionStorage } = await setupWorker({
      initialState: state,
      initialUpdateCheck: {
        installedVersion: "1.0.0",
        latestReleaseUrl: "https://github.com/LeUKi/linuxdo-friends/releases/latest",
        status: "up-to-date",
        latestVersion: "1.0.0",
        checkedAt: "2026-06-28T00:00:00.000Z",
        source: "github_release"
      },
      initialSession: {
        [SITE_DATA_PROGRESS_STORAGE_KEY]: { taskId: "old" },
        [PAGE_SCRIPT_STATUS_STORAGE_KEY]: { status: "connected" },
        "linuxdoFriendsUiScene.tab": "feed"
      },
      initialCloudAuth: cloudAuthFixture()
    });

    const response = await send({ type: "resetExtension" });

    expect(response).toMatchObject({
      ok: true,
      data: {
        friends: {},
        settings: defaultAppState.settings,
        lastSync: { ok: true, message: "已全量重置插件。" }
      }
    });
    expect((response as { ok: true; data: typeof defaultAppState }).data.currentAccount).toBeUndefined();
    expect(localStorage.dump()).toMatchObject({
      linuxdoFriendsState: {
        friends: {}
      }
    });
    expect((localStorage.dump().linuxdoFriendsState as typeof defaultAppState).currentAccount).toBeUndefined();
    expect(localStorage.dump()).not.toHaveProperty(CLOUD_AUTH_STORAGE_KEY);
    expect(localStorage.dump()).not.toHaveProperty("linuxdoFriendsUpdateCheck");
    expect(sessionStorage.dump()).not.toHaveProperty(SITE_DATA_PROGRESS_STORAGE_KEY);
    expect(sessionStorage.dump()).not.toHaveProperty(PAGE_SCRIPT_STATUS_STORAGE_KEY);
    expect(sessionStorage.dump()).not.toHaveProperty("linuxdoFriendsUiScene.tab");
  });
});

function laoFindsNotificationState(settings: Partial<AppState["settings"]> = {}): AppState {
  const state = addFriendFromProfile(defaultAppState, { username: "neo", refreshedAt: "2026-06-28T00:00:00.000Z" });
  return {
    ...state,
    settings: { ...state.settings, ...settings },
    laoFindsStartedAt: "2026-06-27T00:00:00.000Z",
    dredgeRules: [
      normalizeDredgeRule({
        schemaVersion: 3,
        id: "rule-topic",
        name: "Topic",
        enabled: true,
        mode: "allow",
        usernames: ["neo"],
        kinds: ["topic"],
        expression: null,
        createdAt: "2026-06-28T00:00:00.000Z",
        updatedAt: "2026-06-28T00:00:00.000Z"
      })
    ],
    laoFindsItems: {
      "topic:neo:1": {
        id: "topic:neo:1",
        activityId: "topic:neo:1",
        collectedAt: "2026-06-28T00:00:01.000Z",
        matchedRuleIds: ["rule-topic"],
        activity: {
          id: "topic:neo:1",
          username: "neo",
          kind: "topic",
          title: "AI 工具",
          url: "/t/topic/1",
          occurredAt: "2026-06-28T00:00:00.500Z"
        }
      }
    }
  };
}

function pageProbe(status: "ready" | "challenge", url = "https://linux.do/latest") {
  return { ok: true, page: { status, url, title: "LINUX DO", hasLauncher: true } };
}

function pageRepairTabs(response?: unknown) {
  const tab = { id: 123, windowId: 7, url: "https://linux.do/latest", active: true };
  return {
    query: vi.fn(async (_query?: chrome.tabs.QueryInfo) => [tab]),
    sendMessage: vi.fn(async (_tabId?: number, _command?: { type: string }) => response),
    get: vi.fn(async () => tab),
    update: vi.fn(async () => tab),
    reload: vi.fn(async () => undefined),
    create: vi.fn(async () => ({ id: 999 }))
  };
}

type MockTabs = {
  query: ReturnType<typeof vi.fn>;
  sendMessage: ReturnType<typeof vi.fn>;
  get?: ReturnType<typeof vi.fn>;
  update?: ReturnType<typeof vi.fn>;
  reload?: ReturnType<typeof vi.fn>;
  create?: ReturnType<typeof vi.fn>;
};

async function setupWorker(
  overrides: {
    tabs?: MockTabs;
    initialState?: unknown;
    initialEmojiCatalog?: unknown;
    configureLocalStorage?: (storage: ReturnType<typeof createMockStorage>) => void;
    initialUpdateCheck?: unknown;
    initialSession?: Record<string, unknown>;
    initialCloudAuth?: Record<string, unknown>;
    initialCloudVerifier?: string;
    includeSessionAccessLevel?: boolean;
    includeSidePanel?: boolean;
    firefoxDataPermissions?: string[];
    targetBrowser?: "chrome" | "firefox";
    realAvatars?: boolean;
  } = {}
) {
  let avatarService: ReturnType<typeof import("./avatars")["createAvatarCacheService"]> | undefined;
  vi.doMock("./avatars", async (importOriginal) => {
    const actual = await importOriginal<typeof import("./avatars")>();
    return { createAvatarCacheService: (deps: Parameters<typeof actual.createAvatarCacheService>[0]) => {
      avatarService = overrides.realAvatars ? actual.createAvatarCacheService(deps) : {
        enqueue: vi.fn(async () => undefined), reset: vi.fn(async () => undefined), cancel: vi.fn(), idle: async () => undefined
      };
      return avatarService;
    } };
  });
  let imageEpoch = 0;
  const imageRecords = new Map<string, EmojiImageRecord>();
  const imageBytes = () => [...imageRecords.values()].reduce((sum, image) => sum + image.byteLength, 0);
  const imageStore = {
    getEpoch: vi.fn(async () => imageEpoch),
    beginBatch: vi.fn(async () => ++imageEpoch),
    inventory: vi.fn(async () => ({ images: [...imageRecords.values()], bytes: imageBytes(), epoch: imageEpoch })),
    get: vi.fn(async ({ name, url }: { name: string; url?: string }) => (url ? imageRecords.get(url) : undefined) ?? [...imageRecords.values()].find((image) => image.names.includes(name))),
    put: vi.fn(async (record: EmojiImageRecord, epoch: number) => {
      if (epoch !== imageEpoch) return { stored: false, bytes: imageBytes() };
      imageRecords.set(record.url, record);
      return { stored: true, bytes: imageBytes() };
    }),
    link: vi.fn(async (_url: string, _names: string[], epoch: number) => epoch === imageEpoch),
    prune: vi.fn(async (_urls: string[], epoch: number) => epoch === imageEpoch),
    clear: vi.fn(async () => { imageRecords.clear(); return ++imageEpoch; })
  };
  vi.doMock("../storage/emojiImageStorage", () => ({ emojiImageStore: imageStore }));
  let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
  const startupListeners: Array<() => void> = [];
  const alarmListeners: Array<(alarm: chrome.alarms.Alarm) => void> = [];
  const notificationClickListeners: Array<(notificationId: string) => void> = [];
  const actionClickListeners: Array<() => void> = [];
  const tabUpdateListeners: Array<(tabId: number, change: { url?: string; status?: string }) => void> = [];
  const storageChangeListeners: Array<(changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void> = [];
  const runtime = {
    id: "linuxdo-friends",
    sendMessage: vi.fn(),
    openOptionsPage: vi.fn(),
    getURL: vi.fn((path: string) => `chrome-extension://linuxdo-friends/${path}`),
    onMessage: {
      addListener: vi.fn((callback) => {
        listener = callback;
      })
    },
    onStartup: {
      addListener: vi.fn((callback) => {
        startupListeners.push(callback);
      })
    }
  };
  const tabs = {
    onUpdated: { addListener: vi.fn((callback) => tabUpdateListeners.push(callback)) },
    query: vi.fn(async () => []),
    sendMessage: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    reload: vi.fn(),
    create: vi.fn(),
    ...overrides.tabs
  };
  const windows = {
    create: vi.fn(async () => ({ id: 77 })),
    remove: vi.fn(async () => undefined),
    update: vi.fn()
  };
  const sidePanel = {
    open: vi.fn(),
    setPanelBehavior: vi.fn()
  };
  const sidebarAction = { open: vi.fn(async () => undefined) };
  const permissions = {
    getAll: vi.fn(async () => ({ data_collection: overrides.firefoxDataPermissions ?? [] })),
    request: vi.fn(async () => true)
  };
  const alarms = {
    create: vi.fn(async () => undefined),
    clear: vi.fn(async () => true),
    onAlarm: {
      addListener: vi.fn((callback) => {
        alarmListeners.push(callback);
      })
    }
  };
  const notifications = {
    create: vi.fn(async () => undefined),
    onClicked: {
      addListener: vi.fn((callback) => {
        notificationClickListeners.push(callback);
      })
    }
  };
  const sessionStorage = {
    ...createMockStorage(overrides.initialSession ?? {}),
    ...(overrides.includeSessionAccessLevel === false ? {} : { setAccessLevel: vi.fn() })
  };
  const localStorage = {
    ...createMockStorage({
      [EMOJI_CATALOG_STORAGE_KEY]: overrides.initialEmojiCatalog ?? { schemaVersion: 1, entries: [], lastSuccessAt: new Date().toISOString() },
      ...(overrides.initialState ? { linuxdoFriendsState: overrides.initialState } : {}),
      ...(overrides.initialUpdateCheck ? { linuxdoFriendsUpdateCheck: overrides.initialUpdateCheck } : {}),
      ...(overrides.initialCloudAuth ? { [CLOUD_AUTH_STORAGE_KEY]: overrides.initialCloudAuth } : {}),
      ...(overrides.initialCloudVerifier ? { linuxdoFriendsCloudAuthVerifier: overrides.initialCloudVerifier, linuxdoFriendsCloudAuthWindowId: 77 } : {})
    }),
    setAccessLevel: vi.fn()
  };
  overrides.configureLocalStorage?.(localStorage);
  vi.stubGlobal("__TARGET_BROWSER__", overrides.targetBrowser ?? (overrides.firefoxDataPermissions ? "firefox" : "chrome"));
  vi.stubGlobal("chrome", {
    runtime: {
      ...runtime,
      getManifest: vi.fn(() => ({
        version: "1.0.0",
        ...(overrides.firefoxDataPermissions ? { browser_specific_settings: { gecko: { id: "linuxdo-friends@lafish" } } } : {})
      }))
    },
    storage: {
      local: localStorage,
      session: sessionStorage,
      onChanged: {
        addListener: vi.fn((callback) => storageChangeListeners.push(callback)),
        removeListener: vi.fn()
      }
    },
    tabs,
    windows,
    sidePanel: overrides.includeSidePanel === false ? undefined : sidePanel,
    action: {
      onClicked: { addListener: vi.fn((callback) => actionClickListeners.push(callback)) }
    },
    permissions,
    alarms,
    notifications
  });
  if (overrides.firefoxDataPermissions) {
    vi.stubGlobal("browser", { sidebarAction, permissions });
  }

  await import("./serviceWorker");
  expect(listener).toBeTruthy();
  return {
    imageStore,
    waitForAvatars: () => avatarService?.idle(),
    imageRecords,
    runtime,
    localStorage,
    sidePanel,
    sessionStorage,
    tabs,
    windows,
    alarms,
    notifications,
    sidebarAction,
    triggerTabUpdate(tabId: number, change: { url?: string; status?: string }) {
      for (const listener of tabUpdateListeners) listener(tabId, change);
    },
    triggerActionClick() {
      for (const listener of actionClickListeners) listener();
    },
    async triggerStorageChange(changes: Record<string, chrome.storage.StorageChange>, areaName: string) {
      for (const listener of storageChangeListeners) listener(changes, areaName);
      await Promise.resolve();
      await Promise.resolve();
    },
    async triggerAlarm(name: string) {
      for (const alarmListener of alarmListeners) {
        alarmListener({ name, scheduledTime: Date.now() });
      }
      await flushAsync();
    },
    async triggerStartup() {
      for (const startupListener of startupListeners) startupListener();
      await flushAsync();
    },
    triggerNotificationClick(notificationId: string) {
      for (const listener of notificationClickListeners) listener(notificationId);
    },
    send(message: unknown, sender: chrome.runtime.MessageSender = {}) {
      return new Promise((resolve) => {
        listener?.(message, sender, resolve);
      });
    }
  };
}

function createPendingChallengeFetch() {
  let resolveFetch: (response: Response) => void = () => undefined;
  const pendingFetch = new Promise<Response>((resolve) => {
    resolveFetch = resolve;
  });
  return {
    fetchImpl: vi.fn(() => pendingFetch),
    release() {
      resolveFetch(challengeResponse());
    }
  };
}

function sendCloudExchangeCode(
  send: (message: unknown, sender?: chrome.runtime.MessageSender) => Promise<unknown>,
  code: string
) {
  return send(
    { type: "cloudSaveExchangeCode", code },
    { url: "https://linuxdo-cloud-save.lafish.workers.dev/auth/complete/browser_code?code=redacted" }
  );
}

async function waitForCloudAuth(
  localStorage: ReturnType<typeof createMockStorage>,
  predicate: (auth: Record<string, unknown>) => boolean
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await flushAsync();
    const auth = localStorage.dump()[CLOUD_AUTH_STORAGE_KEY];
    if (auth && typeof auth === "object" && !Array.isArray(auth) && predicate(auth as Record<string, unknown>)) {
      return auth as Record<string, unknown>;
    }
  }
  throw new Error("Timed out waiting for stored cloud auth metadata.");
}

async function flushAsync() {
  for (let index = 0; index < 4; index += 1) {
    await Promise.resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let index = 0; index < 4; index += 1) {
    await Promise.resolve();
  }
}

function createPendingJsonFetch(payload: unknown) {
  let resolveFetch: (response: Response) => void = () => undefined;
  const pendingFetch = new Promise<Response>((resolve) => {
    resolveFetch = resolve;
  });
  return {
    fetchImpl: vi.fn(() => pendingFetch),
    release() {
      resolveFetch(new Response(JSON.stringify(payload), { status: 200 }));
    }
  };
}

function profileResponse(username: string, name: string): Response {
  return new Response(
    JSON.stringify({
      user: {
        username,
        name,
        avatar_template: `/user_avatar/linux.do/${username.toLowerCase()}/{size}/1.png`
      }
    }),
    { status: 200 }
  );
}

function challengeResponse(status = 429): Response {
  return new Response(
    "<!doctype html><html><head><title>Just a moment...</title></head><body><span id='challenge-error-text'>Enable JavaScript and cookies to continue</span></body></html>",
    { status, headers: { "content-type": "text/html; charset=UTF-8" } }
  );
}

function cloudAuthFixture() {
  return {
    app: "linuxdo-friends",
    linuxDoId: "42",
    tokenType: "Bearer",
    tokenKind: "jwt",
    token: "secret-token",
    boundAt: "2026-06-29T00:00:00.000Z"
  };
}

function cloudExchangeResponse(
  overrides: Partial<Record<"app" | "linux_do_id" | "token" | "token_kind" | "token_type", string>> = {}
): Response {
  return new Response(
    JSON.stringify({
      app: "linuxdo-friends",
      linux_do_id: "42",
      token: "secret-token",
      token_kind: "jwt",
      token_type: "Bearer",
      ...overrides
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

function minimalFriend(username: string) {
  return {
    username,
    groups: [],
    upgradedAt: "2026-06-29T00:00:00.000Z",
    updatedAt: "2026-06-29T00:00:00.000Z"
  };
}

function requestStatsFixture(total = 7) {
  return {
    total,
    byFamily: { activity: total },
    days: {
      "2026-07-02": {
        date: "2026-07-02",
        total,
        hours: { "09": total },
        byFamily: { activity: total }
      }
    }
  };
}

function configResponse(overrides: Partial<Record<string, unknown>> = {}): Response {
  return new Response(
    JSON.stringify({
      schemaVersion: 1,
      source: "linuxdo-friends",
      exportedAt: "2026-06-29T00:00:00.000Z",
      friends: {},
      settings: { refreshIntervalMinutes: 60 },
      ...overrides
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

function configSlotResponse(overrides: Partial<Record<string, unknown>> = {}): Response {
  return new Response(
    JSON.stringify({
      found: true,
      app: "linuxdo-friends",
      slot: "config",
      data: {
        schemaVersion: 1,
        source: "linuxdo-friends",
        exportedAt: "2026-06-29T00:00:00.000Z",
        friends: {},
        settings: { refreshIntervalMinutes: 60 },
        ...overrides
      },
      version: 1,
      updatedAt: "2026-06-29T00:01:00.000Z"
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

function dredgeRuleFixture({
  id,
  name,
  username,
  kind,
  expression = null
}: {
  id: string;
  name: string;
  username: Username;
  kind: ActivityRefreshKind;
  expression?: DredgeExpression | null;
}): DredgeRule {
  return {
    schemaVersion: 4,
    id,
    name,
    enabled: true,
    mode: "allow",
    usernames: [username],
    cases: [{ id: `${id}:${kind}`, kind, expression }],
    createdAt: "2026-06-28T00:00:00.000Z",
    updatedAt: "2026-06-28T00:00:00.000Z"
  };
}
