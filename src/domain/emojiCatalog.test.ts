import { describe, expect, it } from "vitest";
import { EMOJI_CATALOG_TTL_MS, EMOJI_RETRY_DELAY_MS, emojiCatalogDueAt, emptyEmojiCatalog, normalizeEmojiCatalog, normalizeEmojiUrl, parseEmojiCatalog } from "./emojiCatalog";

const now = Date.parse("2026-09-29T00:00:00.000Z");

describe("emoji catalog parsing and local normalization", () => {
  it("reads grouped emoji names and resolves site-relative images", () => {
    expect(parseEmojiCatalog({ people: [{ name: "hugs", url: "/images/emoji/hugs.png" }], custom: [{ name: "custom_name", url: "https://cdn.example/emoji.png" }] })).toEqual([
      { name: "hugs", url: "https://linux.do/images/emoji/hugs.png", group: "people" },
      { name: "custom_name", url: "https://cdn.example/emoji.png", group: "custom" }
    ]);
  });

  it("preserves original emoji names and deduplicates them across groups", () => {
    expect(parseEmojiCatalog({ first: [{ name: "custom-Name:skin-tone-2" }], second: [{ name: "custom-Name:skin-tone-2", url: "/updated.png" }] })).toEqual([
      { name: "custom-Name:skin-tone-2", group: "second", url: "https://linux.do/updated.png" }
    ]);
  });

  it.each([null, [], "<html>CF</html>", { group: null }, { group: {} }, { group: [null] }, { group: ["hugs"] }, { group: [{ name: " " }] }, { group: [{ name: 1 }] }, { group: [{ name: "hugs", url: 12 }] }])("rejects malformed grouped data: %j", (value) => {
    expect(() => parseEmojiCatalog(value)).toThrow();
  });

  it.each(["javascript:alert(1)", "data:image/png;base64,aaa", "http://linux.do/a.png", "https://user:secret@linux.do/a.png"])("rejects unsafe emoji image URL %s", (url) => {
    expect(() => normalizeEmojiUrl(url)).toThrow();
  });

  it("allows missing images so names remain usable offline", () => {
    expect(normalizeEmojiUrl(undefined)).toBeUndefined();
    expect(parseEmojiCatalog({ custom: [{ name: "no_image", url: "" }] })).toEqual([{ name: "no_image", group: "custom", url: undefined }]);
  });

  it("normalizes persisted status and rejects invalid dates", () => {
    const persisted = { schemaVersion: 1, entries: [{ name: "hugs", group: "people", url: "/hugs.png" }], lastSuccessAt: "invalid", lastAttemptAt: new Date(now).toISOString(), nextRetryAt: 123, lastError: "CF", waitingForPage: true };
    expect(normalizeEmojiCatalog(persisted)).toEqual({ ...persisted, entries: [{ name: "hugs", group: "people", url: "https://linux.do/hugs.png" }], lastSuccessAt: undefined, nextRetryAt: undefined });
    expect(normalizeEmojiCatalog({ schemaVersion: 2, entries: [] })).toEqual(emptyEmojiCatalog());
    expect(normalizeEmojiCatalog({ schemaVersion: 1, entries: [{ name: 12 }] })).toEqual(emptyEmojiCatalog());
  });

  it("handles special group names without prototype pollution", () => {
    const entries = [{ name: "hugs", group: "__proto__", url: "/hugs.png" }];
    expect(normalizeEmojiCatalog({ schemaVersion: 1, entries }).entries[0]).toMatchObject({ name: "hugs", group: "__proto__" });
    expect(({} as Record<string, unknown>).name).toBeUndefined();
  });
});

describe("emoji catalog update deadlines", () => {
  it("is immediately due before first success", () => {
    expect(emojiCatalogDueAt(emptyEmojiCatalog(), now)).toBe(now);
  });

  it("is due exactly 15 days after success regardless of last attempt", () => {
    const state = { ...emptyEmojiCatalog(), lastSuccessAt: new Date(now).toISOString(), lastAttemptAt: new Date(now + 1234).toISOString() };
    expect(emojiCatalogDueAt(state, now)).toBe(now + EMOJI_CATALOG_TTL_MS);
    expect(EMOJI_CATALOG_TTL_MS).toBe(15 * 24 * 60 * 60 * 1000);
    expect(EMOJI_RETRY_DELAY_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("respects retry-after extending past the normal cache deadline", () => {
    const state = { ...emptyEmojiCatalog(), lastSuccessAt: new Date(now - EMOJI_CATALOG_TTL_MS).toISOString(), nextRetryAt: new Date(now + EMOJI_RETRY_DELAY_MS).toISOString() };
    expect(emojiCatalogDueAt(state, now)).toBe(now + EMOJI_RETRY_DELAY_MS);
  });

  it("does not shorten a fresh catalog TTL after an early manual failure", () => {
    const state = { ...emptyEmojiCatalog(), lastSuccessAt: new Date(now).toISOString(), nextRetryAt: new Date(now + EMOJI_RETRY_DELAY_MS).toISOString() };
    expect(emojiCatalogDueAt(state, now)).toBe(now + EMOJI_CATALOG_TTL_MS);
  });
});
