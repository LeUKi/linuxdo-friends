import { describe, expect, it, vi } from "vitest";
import { emojiCatalogWithBundledFallback } from "./emojiCatalogView";
import { emptyEmojiCatalog } from "./emojiCatalog";
vi.mock("./bundledEmoji", () => ({ bundledEmojiEntries: [{ name: "heart", url: "https://linux.do/heart.png?v=15", group: "emotion" }] }));

describe("offline bundled catalog baseline", () => {
  it("provides names and full versioned URIs without inventing an online success time", () => {
    expect(emojiCatalogWithBundledFallback(emptyEmojiCatalog())).toEqual({ schemaVersion: 1, entries: [{ name: "heart", url: "https://linux.do/heart.png?v=15", group: "emotion" }] });
  });
  it("preserves the failed online attempt while displaying bundled entries", () => {
    expect(emojiCatalogWithBundledFallback({ ...emptyEmojiCatalog(), lastError: "CF", nextRetryAt: "2026-10-01T00:00:00Z" })).toMatchObject({ lastError: "CF", nextRetryAt: "2026-10-01T00:00:00Z", entries: [{ name: "heart" }] });
  });
  it("uses an authoritative empty online directory instead of resurrecting removed names", () => {
    const state = { ...emptyEmojiCatalog(), lastSuccessAt: "2026-09-29T00:00:00Z" };
    expect(emojiCatalogWithBundledFallback(state)).toBe(state);
  });
  it("keeps existing local catalog entries usable across upgrades", () => {
    const state = { ...emptyEmojiCatalog(), entries: [{ name: "custom", group: "custom" }] };
    expect(emojiCatalogWithBundledFallback(state)).toBe(state);
  });
});
