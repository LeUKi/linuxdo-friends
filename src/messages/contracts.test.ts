import { describe, expect, it } from "vitest";
import { isBackgroundCommand } from "./contracts";

describe("message contracts", () => {
  it("accepts 10-second to 720-minute dredge intervals and rejects values outside that range", () => {
    for (const interval of [10 / 60, 59 / 60, 1, 5, 20, 720]) {
      expect(isBackgroundCommand({ type: "updateSettings", settings: { timedActivityRefreshIntervalMinutes: interval } })).toBe(true);
    }
    for (const interval of [0, 9 / 60, 721, NaN, Infinity, "10"]) {
      expect(isBackgroundCommand({ type: "updateSettings", settings: { timedActivityRefreshIntervalMinutes: interval } })).toBe(false);
    }
  });

  it("accepts cache reads for emoji names and versioned image URIs", () => {
    for (const name of ["hugs", "+1", "bili_052", "猫猫"]) {
      expect(isBackgroundCommand({ type: "getCachedEmojiImage", name })).toBe(true);
      expect(isBackgroundCommand({ type: "getCachedEmojiImage", name, url: "https://linux.do/uploads/emoji.png?v=15" })).toBe(true);
    }
    expect(isBackgroundCommand({ type: "getCachedEmojiImage", name: "hugs", url: "https://linuxdo-uploads.s3.ldstatic.com/original/image.png" })).toBe(true);
  });

  it("rejects invalid cached-image names and unsafe URLs before dispatch", () => {
    for (const name of [undefined, "", " ", 1, "a\u0000b", "a".repeat(257)]) {
      expect(isBackgroundCommand({ type: "getCachedEmojiImage", name })).toBe(false);
    }
    for (const url of [null, 1, "", "https://evil.example/a.png", "http://linux.do/a.png", "https://user@linux.do/a.png", "data:image/png;base64,a", "https://linux.do/" + "a".repeat(8192)]) {
      expect(isBackgroundCommand({ type: "getCachedEmojiImage", name: "hugs", url })).toBe(false);
    }
  });

  it("accepts rule-derived manual activity refresh ownership", () => {
    expect(
      isBackgroundCommand({
        type: "refreshFriendActivity",
        scope: { kind: "topic", usernames: ["neo"] },
        trigger: "manual",
        timedRunId: "timed-activity:1:manual"
      })
    ).toBe(true);
  });

  it("accepts clearing all Lao Finds items as a no-payload command", () => {
    expect(isBackgroundCommand({ type: "clearLaoFindsItems" })).toBe(true);
  });

  it("accepts telegram digest notification enablement in settings patches", () => {
    expect(
      isBackgroundCommand({
        type: "updateSettings",
        settings: { laoFindsTelegramNotificationsEnabled: true }
      })
    ).toBe(true);
  });

  it("rejects invalid telegram digest notification enablement in settings patches", () => {
    expect(
      isBackgroundCommand({
        type: "updateSettings",
        settings: { laoFindsTelegramNotificationsEnabled: "yes" }
      })
    ).toBe(false);
  });

  it("accepts normalized friend notes up to 80 characters and rejects longer updates", () => {
    expect(isBackgroundCommand({ type: "updateFriend", username: "neo", patch: { note: "中".repeat(80) } })).toBe(true);
    expect(isBackgroundCommand({ type: "updateFriend", username: "neo", patch: { note: "NAS\nlab" } })).toBe(true);
    expect(isBackgroundCommand({ type: "updateFriend", username: "neo", patch: { note: "中".repeat(81) } })).toBe(false);
  });
  it("accepts saved Telegram credentials marker for channel-level test notifications", () => {
    expect(
      isBackgroundCommand({
        type: "testTelegramNotification",
        credentials: { kind: "saved" }
      })
    ).toBe(true);
  });

  it("rejects missing Telegram test credentials", () => {
    expect(
      isBackgroundCommand({
        type: "testTelegramNotification"
      })
    ).toBe(false);
  });

  it("accepts draft Telegram credentials for one-off test notifications", () => {
    expect(
      isBackgroundCommand({
        type: "testTelegramNotification",
        credentials: { kind: "draft", botToken: "draft-token", chatId: "12345" }
      })
    ).toBe(true);
  });

  it("rejects invalid draft Telegram test credentials", () => {
    expect(
      isBackgroundCommand({
        type: "testTelegramNotification",
        credentials: { kind: "draft", botToken: 123, chatId: "12345" }
      })
    ).toBe(false);
  });

  it("accepts valid content-script session storage commands", () => {
    expect(isBackgroundCommand({ type: "sessionStorageGet", keys: ["one", "two"] })).toBe(true);
    expect(isBackgroundCommand({ type: "sessionStorageSet", values: { one: 1 } })).toBe(true);
    expect(isBackgroundCommand({ type: "sessionStorageRemove", keys: "one" })).toBe(true);
  });

  it("rejects malformed content-script session storage commands", () => {
    expect(isBackgroundCommand({ type: "sessionStorageGet", keys: 1 })).toBe(false);
    expect(isBackgroundCommand({ type: "sessionStorageSet", values: null })).toBe(false);
    expect(isBackgroundCommand({ type: "sessionStorageRemove", keys: ["one", 2] })).toBe(false);
  });

});
