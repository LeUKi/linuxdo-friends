// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchEmojiImage, MAX_EMOJI_IMAGE_BYTES, validateEmojiImageBlob } from "./emojiImages";

const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lxkAAAAASUVORK5CYII="), (character) => character.charCodeAt(0));
const allowedUrl = "https://linux.do/images/emoji/a.png";
const signal = () => new AbortController().signal;
const imageResponse = (contentType = "image/png") => new Response(png, { headers: { "content-type": contentType } });

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("emoji binary download", () => {
  it.each([[allowedUrl, "include"], ["https://linuxdo-uploads.s3.ldstatic.com/a.png?signature=123", "omit"]])("uses correct credentials and blocks redirects for %s", async (url, credentials) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(imageResponse());
    const decode = vi.fn(async (_blob: Blob) => undefined);
    const result = await fetchEmojiImage(url, signal(), fetchImpl, decode);
    expect(fetchImpl).toHaveBeenCalledWith(url, expect.objectContaining({ credentials, redirect: "error", cache: "no-cache", signal: expect.any(AbortSignal) }));
    expect(decode).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: true, contentType: "image/png", byteLength: png.length });
    if (result.ok) expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(png);
  });

  it("does not request a URL outside allowed domains", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await fetchEmojiImage("https://outside.example/a.png", signal(), fetchImpl);
    expect(result).toMatchObject({ ok: false, reason: "invalid_response" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([200, 403, 429])("recognizes challenge HTML with HTTP %i even under an image MIME", async (status) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("<html><title>Just a moment...</title></html>", { status, headers: { "content-type": "image/png" } }));
    const decode = vi.fn(async () => undefined);
    expect(await fetchEmojiImage(allowedUrl, signal(), fetchImpl, decode)).toMatchObject({ ok: false, reason: "challenge" });
    expect(decode).not.toHaveBeenCalled();
  });

  it("recognizes the Cloudflare header without decoding a body", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(png, { headers: { "content-type": "image/png", "cf-mitigated": "challenge" } }));
    const decode = vi.fn(async () => undefined);
    expect(await fetchEmojiImage(allowedUrl, signal(), fetchImpl, decode)).toMatchObject({ ok: false, reason: "challenge" });
    expect(decode).not.toHaveBeenCalled();
  });

  it.each([[403, "blocked"], [429, "rate_limited"], [500, "network_error"]] as const)("classifies HTTP %i and keeps retry-after", async (status, reason) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("failure", { status, headers: { "retry-after": "120" } }));
    expect(await fetchEmojiImage(allowedUrl, signal(), fetchImpl)).toMatchObject({ ok: false, reason, retryAfterMs: 120000 });
  });

  it("retains HTTP-date rate limit information", async () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-09-29T00:00:00.000Z");
    vi.setSystemTime(now);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("slow", { status: 429, headers: { "retry-after": new Date(now + 60000).toUTCString() } }));
    expect(await fetchEmojiImage(allowedUrl, signal(), fetchImpl)).toMatchObject({ ok: false, reason: "rate_limited", retryAfterMs: 60000 });
  });

  it.each([[403, "blocked"], [429, "rate_limited"]] as const)("preserves stop-queue HTTP %i even with an oversized error response", async (status, reason) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("error", { status, headers: { "content-type": "image/png", "content-length": String(MAX_EMOJI_IMAGE_BYTES + 1) } }));
    expect(await fetchEmojiImage(allowedUrl, signal(), fetchImpl)).toMatchObject({ ok: false, reason });
  });

  it.each(["text/html", "application/json", "image/svg+xml", "application/octet-stream", ""])("rejects unsupported MIME %s", async (contentType) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(imageResponse(contentType));
    const decode = vi.fn(async () => undefined);
    expect(await fetchEmojiImage(allowedUrl, signal(), fetchImpl, decode)).toMatchObject({ ok: false, reason: "invalid_response" });
    expect(decode).not.toHaveBeenCalled();
  });

  it.each(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"])("passes supported %s through the decoder without re-encoding", async (contentType) => {
    const blob = new Blob([png], { type: contentType });
    const decode = vi.fn(async (_blob: Blob) => undefined);
    const result = await validateEmojiImageBlob(blob, contentType, decode);
    expect(decode).toHaveBeenCalledWith(blob);
    expect(result).toEqual({ ok: true, blob, contentType, byteLength: blob.size });
  });

  it("rejects empty data and decode failures instead of storing them", async () => {
    expect(await validateEmojiImageBlob(new Blob([], { type: "image/png" }))).toMatchObject({ ok: false, reason: "invalid_response" });
    const decode = vi.fn(async () => { throw new Error("invalid bitstream"); });
    expect(await validateEmojiImageBlob(new Blob(["not an image"], { type: "image/png" }), undefined, decode)).toMatchObject({ ok: false, reason: "invalid_response" });
  });

  it("validates page-fallback blobs with the same challenge and size checks", async () => {
    expect(await validateEmojiImageBlob(new Blob(["<html><title>Just a moment...</title></html>"], { type: "text/html" }))).toMatchObject({ ok: false, reason: "challenge" });
    expect(await validateEmojiImageBlob(new Blob([new Uint8Array(MAX_EMOJI_IMAGE_BYTES + 1)], { type: "image/png" }))).toMatchObject({ ok: false, reason: "invalid_response" });
  });

  it("uses native bitmap decoding and closes the decoded bitmap", async () => {
    const close = vi.fn();
    const decode = vi.fn(async () => ({ width: 1, height: 1, close }));
    vi.stubGlobal("createImageBitmap", decode);
    const result = await validateEmojiImageBlob(new Blob([png], { type: "image/png" }));
    expect(result.ok).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("closes the bitmap even when decoded dimensions are invalid", async () => {
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 0, height: 0, close })));
    expect(await validateEmojiImageBlob(new Blob([png], { type: "image/png" }))).toMatchObject({ ok: false, reason: "invalid_response" });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("rejects images when no actual decoder is available", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    expect(await validateEmojiImageBlob(new Blob([png], { type: "image/png" }))).toMatchObject({ ok: false, reason: "invalid_response" });
  });

  it("enforces announced and streamed resource limits before decoding", async () => {
    const decode = vi.fn(async () => undefined);
    const headerFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(png, { headers: { "content-type": "image/png", "content-length": String(MAX_EMOJI_IMAGE_BYTES + 1) } }));
    expect(await fetchEmojiImage(allowedUrl, signal(), headerFetch, decode)).toMatchObject({ ok: false, reason: "invalid_response" });
    let part = 0;
    const cancelled = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(part++ < 2 ? MAX_EMOJI_IMAGE_BYTES / 2 : 1)); }, cancel: cancelled });
    const streamFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { headers: { "content-type": "image/png", "content-length": "10" } }));
    expect(await fetchEmojiImage(allowedUrl, signal(), streamFetch, decode)).toMatchObject({ ok: false, reason: "invalid_response" });
    expect(cancelled).toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
  });

  it("does not start an already-cancelled download", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await fetchEmojiImage(allowedUrl, controller.signal, fetchImpl)).toMatchObject({ ok: false, reason: "network_error" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(["external", "timeout"] as const)("aborts the fetch on %s cancellation", async (kind) => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let requestSignal: AbortSignal | null | undefined;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation((_url, options) => {
      requestSignal = options?.signal;
      return new Promise<Response>((_resolve, reject) => {
        requestSignal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    });
    const result = fetchEmojiImage(allowedUrl, controller.signal, fetchImpl);
    if (kind === "external") controller.abort();
    else await vi.advanceTimersByTimeAsync(20000);
    expect(await result).toMatchObject({ ok: false, reason: "network_error" });
    expect(requestSignal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a network rejection recoverable", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
    expect(await fetchEmojiImage(allowedUrl, signal(), fetchImpl)).toMatchObject({ ok: false, reason: "network_error" });
  });
});
