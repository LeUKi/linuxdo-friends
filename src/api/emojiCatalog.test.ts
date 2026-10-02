import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchEmojiCatalog, retryAfterMilliseconds } from "./emojiCatalog";

const now = Date.parse("2026-09-29T00:00:00.000Z");

describe("emoji catalog HTTP adapter", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); });

  it("requests the ordinary logged-in endpoint and reports request stats", async () => {
    const catalog = { people: [{ name: "hugs", url: "/hugs.png" }] };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(catalog)));
    const result = await fetchEmojiCatalog(fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith("https://linux.do/emojis.json", expect.objectContaining({ credentials: "include", cache: "no-cache", headers: { Accept: "application/json" }, signal: expect.any(AbortSignal) }));
    expect(result).toEqual({ ok: true, catalog, requestCount: 1, requestAttemptedAts: [new Date(now).toISOString()] });
  });

  it.each([200, 403, 429])("recognizes a CF challenge even with HTTP %i", async (status) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('<html><title>Just a moment...</title></html>', { status, headers: { "content-type": "text/html" } }));
    expect(await fetchEmojiCatalog(fetchImpl)).toMatchObject({ ok: false, reason: "challenge", requestCount: 1 });
  });

  it("recognizes cf-mitigated headers independently of body", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { headers: { "cf-mitigated": "challenge" } }));
    expect(await fetchEmojiCatalog(fetchImpl)).toMatchObject({ ok: false, reason: "challenge" });
  });

  it.each([
    [403, "forbidden", "blocked"], [429, "slow down", "rate_limited"], [500, "error", "network_error"],
    [200, '<html><title>Sign in</title></html>', "invalid_response"], [200, "not json", "invalid_response"]
  ])("classifies status %i body %s", async (status, body, reason) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status }));
    expect(await fetchEmojiCatalog(fetchImpl)).toMatchObject({ ok: false, reason, requestCount: 1 });
  });

  it("retains retry-after metadata for rate limiting", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("slow", { status: 429, headers: { "retry-after": "172800" } }));
    expect(await fetchEmojiCatalog(fetchImpl)).toMatchObject({ ok: false, reason: "rate_limited", retryAfterMs: 172800000 });
  });

  it("turns network rejection into a cache-preserving failure", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("network disconnected"));
    expect(await fetchEmojiCatalog(fetchImpl)).toMatchObject({ ok: false, reason: "network_error", requestCount: 1, requestAttemptedAts: [new Date(now).toISOString()] });
  });

  it("passes parsed JSON to the catalog validator without mistaking text for CF", async () => {
    const catalog = { custom: [{ name: "cf-mitigated", url: "/hugs.png" }] };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(catalog)));
    expect(await fetchEmojiCatalog(fetchImpl)).toMatchObject({ ok: true, catalog });
  });

  it("interprets seconds and HTTP date retry-after values", () => {
    expect(retryAfterMilliseconds("0", now)).toBe(0);
    expect(retryAfterMilliseconds("120", now)).toBe(120000);
    expect(retryAfterMilliseconds(new Date(now + 60000).toUTCString(), now)).toBe(60000);
    expect(retryAfterMilliseconds(new Date(now - 60000).toUTCString(), now)).toBe(0);
    expect(retryAfterMilliseconds(null, now)).toBeUndefined();
    expect(retryAfterMilliseconds("invalid", now)).toBeUndefined();
  });

  it.each(["999999999999999999999", "9".repeat(400)])("caps huge delta-seconds at the representable Date limit: %s", (value) => {
    const delay = retryAfterMilliseconds(value, now)!;
    expect(delay).toBe(8_640_000_000_000_000 - now);
    expect(new Date(now + delay).toISOString()).toBe("+275760-09-13T00:00:00.000Z");
  });

  it("preserves long valid server delays and ignores invalid numeric syntax", () => {
    expect(retryAfterMilliseconds(String(45 * 24 * 60 * 60), now)).toBe(45 * 24 * 60 * 60 * 1000);
    for (const value of [" ", "-1", "+1", "1.5", "Infinity", "1e30"]) expect(retryAfterMilliseconds(value, now)).toBeUndefined();
  });
});
