import { afterEach, describe, expect, it, vi } from "vitest";
import { validateAvatarFetchResponse, validateAvatarImageBlob } from "./avatarImage";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("avatar image validation", () => {
  it("requires an explicit supported image MIME type", async () => {
    expect(await validateAvatarFetchResponse(new Response("abc", { status: 200 }))).toMatchObject({
      ok: false,
      reason: "invalid_response"
    });
  });

  it("detects Cloudflare HTML without reading the whole body", async () => {
    const html = "<!doctype html><html><head><title>Just a moment...</title></head><body><span id='challenge-error-text'>wait</span></body></html>";
    expect(await validateAvatarFetchResponse(new Response(html, { status: 403, headers: { "content-type": "text/html", "retry-after": "60" } }))).toMatchObject({
      ok: false,
      reason: "challenge",
      retryAfterMs: 60_000
    });
  });

  it("checks size and decode before accepting an avatar", async () => {
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1, height: 1, close })));
    expect(await validateAvatarImageBlob(new Blob(["abc"], { type: "image/png" }))).toMatchObject({
      ok: true,
      byteLength: 3
    });
    expect(close).toHaveBeenCalled();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 0, height: 1, close: vi.fn() })));
    expect(await validateAvatarImageBlob(new Blob(["abc"], { type: "image/png" }))).toMatchObject({
      ok: false,
      reason: "invalid_response"
    });
  });
});
