import { afterEach, describe, expect, it, vi } from "vitest";
import { extractEmojisFromPage, resetContentScriptForTest } from "./contentScript";

afterEach(() => {
  resetContentScriptForTest();
  vi.unstubAllGlobals();
});

describe("page emoji catalog request", () => {
  it("uses the fixed same-origin endpoint and returns request accounting", async () => {
    const catalog = { custom: [{ name: "hugs", url: "/images/hugs.png" }] };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(catalog)));
    vi.stubGlobal("fetch", fetchMock);
    const response = await extractEmojisFromPage();
    expect(fetchMock).toHaveBeenCalledWith("/emojis.json", expect.objectContaining({ credentials: "same-origin", cache: "no-cache" }));
    expect(response).toMatchObject({ ok: true, catalog, requestCount: 1, requestAttemptedAts: [expect.any(String)] });
  });

  it.each([
    [200, '<html><title>Just a moment...</title></html>', "challenge"],
    [403, "forbidden", "blocked"],
    [429, "limited", "rate_limited"],
    [200, "invalid JSON", "invalid_response"]
  ])("classifies failed page responses (%s)", async (status, body, reason) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status, headers: { "retry-after": "172800" } })));
    expect(await extractEmojisFromPage()).toMatchObject({ ok: false, reason, retryAfterMs: 172800000, requestCount: 1 });
  });

  it("reports a failed network attempt without opening a verification page", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await extractEmojisFromPage()).toMatchObject({ ok: false, reason: "network_error", requestCount: 1 });
  });
});
