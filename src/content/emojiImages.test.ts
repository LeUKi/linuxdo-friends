import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmojiImageFetchResult, fetchEmojiImage } from "../api/emojiImages";
import { isContentScriptEmojiImageCommand, normalizeEmojiImagePageUrl } from "../messages/contracts";
import { createPageEmojiImageService } from "./emojiImages";

const url = "https://linux.do/images/emoji/hugs.png";
const dataUrl = "data:image/png;base64,YWJj";
const success = (): EmojiImageFetchResult => ({ ok: true, blob: new Blob(["abc"], { type: "image/png" }), contentType: "image/png", byteLength: 3 });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("page image request contracts", () => {
  it("accepts only the fixed linux.do image paths with a bounded request ID", () => {
    expect(normalizeEmojiImagePageUrl("/images/emoji/hugs.png?version=2#preview")).toBe(`${url}?version=2`);
    expect(normalizeEmojiImagePageUrl("/uploads/default/original/1X/a.gif")).toBe("https://linux.do/uploads/default/original/1X/a.gif");
    expect(isContentScriptEmojiImageCommand({ type: "linuxdoFriends.extractEmojiImage", url, requestId: "job:1:image:2" })).toBe(true);
    expect(isContentScriptEmojiImageCommand({ type: "linuxdoFriends.cancelEmojiImage", requestId: "job:1:image:2" })).toBe(true);
  });

  it.each(["https://linuxdo-uploads.s3.ldstatic.com/a.png", "https://evil.example/images/emoji/a.png", "http://linux.do/images/emoji/a.png", "https://user:password@linux.do/images/emoji/a.png", "/admin/images/emoji/a.png", "/latest.json", "/images/emoji/../../admin/a.png", "/images/emoji/%2e%2e/%2e%2e/admin/a.png", "/images/emoji/..%2f..%2fadmin/a.png", "/images/emoji/a%5cb.png", "/uploads-other/a.png"])("rejects outside, encoded traversal or non-image paths: %s", (input) => {
    expect(() => normalizeEmojiImagePageUrl(input)).toThrow();
    expect(isContentScriptEmojiImageCommand({ type: "linuxdoFriends.extractEmojiImage", url: input, requestId: "one" })).toBe(false);
  });

  it.each([null, {}, { type: "linuxdoFriends.extractEmojiImage", url }, { type: "linuxdoFriends.extractEmojiImage", url, requestId: " " }, { type: "linuxdoFriends.extractEmojiImage", url, requestId: "x".repeat(129) }, { type: "linuxdoFriends.cancelEmojiImage", requestId: 1 }])("rejects malformed content messages: %j", (message) => {
    expect(isContentScriptEmojiImageCommand(message)).toBe(false);
  });
});

describe("bounded page image extraction", () => {
  it("transports validated original bytes as a JSON-safe data URL", async () => {
    const fetchImage = vi.fn<typeof fetchEmojiImage>().mockResolvedValue(success());
    const service = createPageEmojiImageService({ fetchImage });
    const response = await service.extract(url, "one");
    expect(response).toMatchObject({ ok: true, requestId: "one", url, dataUrl, contentType: "image/png", byteLength: 3, requestCount: 1 });
    expect(JSON.parse(JSON.stringify(response))).toEqual(response);
    expect(fetchImage).toHaveBeenCalledWith(url, expect.any(AbortSignal));
  });

  it("never sends disallowed targets to the HTTP adapter", async () => {
    const fetchImage = vi.fn<typeof fetchEmojiImage>();
    const service = createPageEmojiImageService({ fetchImage });
    expect(await service.extract("https://linuxdo-uploads.s3.ldstatic.com/a.png", "one")).toMatchObject({ ok: false, reason: "unavailable", requestCount: 0 });
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it.each(["challenge", "rate_limited", "blocked", "invalid_response", "network_error"] as const)("preserves %s and retry-after for the background queue", async (reason) => {
    const fetchImage = vi.fn<typeof fetchEmojiImage>().mockResolvedValue({ ok: false, reason, message: "failure", retryAfterMs: 120000 });
    const service = createPageEmojiImageService({ fetchImage });
    expect(await service.extract(url, "one")).toMatchObject({ ok: false, requestId: "one", reason, error: "failure", retryAfterMs: 120000, requestCount: 1 });
  });

  it("merges duplicate request IDs without issuing duplicate downloads", async () => {
    const pending = deferred<EmojiImageFetchResult>();
    const fetchImage = vi.fn<typeof fetchEmojiImage>().mockReturnValue(pending.promise);
    const service = createPageEmojiImageService({ fetchImage, toDataUrl: async () => dataUrl });
    const first = service.extract(url, "one");
    expect(service.extract(url, "one")).toBe(first);
    expect(await service.extract("/uploads/other.png", "one")).toMatchObject({ ok: false, reason: "unavailable" });
    pending.resolve(success());
    expect(await first).toMatchObject({ ok: true });
    expect(fetchImage).toHaveBeenCalledTimes(1);
  });

  it("bounds concurrent work and permits new work after completion", async () => {
    const pending = deferred<EmojiImageFetchResult>();
    const fetchImage = vi.fn<typeof fetchEmojiImage>().mockReturnValue(pending.promise);
    const service = createPageEmojiImageService({ fetchImage, toDataUrl: async () => dataUrl });
    const requests = Array.from({ length: 4 }, (_, index) => service.extract(url, `request-${index}`));
    expect(await service.extract(url, "overflow")).toMatchObject({ ok: false, reason: "unavailable", requestCount: 0 });
    pending.resolve(success());
    await Promise.all(requests);
    expect(await service.extract(url, "later")).toMatchObject({ ok: true });
  });

  it("contains adapter errors and invalid image conversion responses", async () => {
    const failing = createPageEmojiImageService({ fetchImage: vi.fn<typeof fetchEmojiImage>().mockRejectedValue(new Error("tab context closed")) });
    expect(await failing.extract(url, "one")).toMatchObject({ ok: false, reason: "network_error" });
    const invalid = createPageEmojiImageService({ fetchImage: vi.fn<typeof fetchEmojiImage>().mockResolvedValue(success()), toDataUrl: async () => "data:text/html;base64,abc" });
    expect(await invalid.extract(url, "two")).toMatchObject({ ok: false, reason: "invalid_response" });
  });
});

describe("page image cancellation races", () => {
  it("aborts an in-flight request immediately and ignores late success", async () => {
    const pending = deferred<EmojiImageFetchResult>();
    let signal: AbortSignal | undefined;
    const fetchImage = vi.fn<typeof fetchEmojiImage>().mockImplementation((_url, value) => { signal = value; return pending.promise; });
    const toDataUrl = vi.fn(async () => dataUrl);
    const service = createPageEmojiImageService({ fetchImage, toDataUrl });
    const response = service.extract(url, "one");
    await Promise.resolve();
    expect(service.cancel("one")).toEqual({ ok: true, requestId: "one", cancelled: true });
    expect(signal?.aborted).toBe(true);
    expect(await response).toMatchObject({ ok: false, reason: "network_error", requestCount: 1 });
    pending.resolve(success());
    await Promise.resolve();
    expect(toDataUrl).not.toHaveBeenCalled();
  });

  it("ignores a late result while converting an already downloaded Blob", async () => {
    const converting = deferred<string>();
    const toDataUrl = vi.fn(() => converting.promise);
    const service = createPageEmojiImageService({ fetchImage: vi.fn<typeof fetchEmojiImage>().mockResolvedValue(success()), toDataUrl });
    const response = service.extract(url, "one");
    await vi.waitFor(() => expect(toDataUrl).toHaveBeenCalled());
    service.cancel("one");
    expect(await response).toMatchObject({ ok: false, reason: "network_error" });
    converting.resolve(dataUrl);
    await Promise.resolve();
  });

  it("remembers a cancellation arriving before its request", async () => {
    const fetchImage = vi.fn<typeof fetchEmojiImage>();
    const service = createPageEmojiImageService({ fetchImage });
    expect(service.cancel("one")).toEqual({ ok: true, requestId: "one", cancelled: false });
    expect(await service.extract(url, "one")).toMatchObject({ ok: false, reason: "network_error", requestCount: 0 });
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("expires cancellation tombstones and bounds them", async () => {
    vi.useFakeTimers();
    const service = createPageEmojiImageService({ fetchImage: vi.fn<typeof fetchEmojiImage>().mockResolvedValue(success()), toDataUrl: async () => dataUrl });
    for (let index = 0; index < 129; index += 1) service.cancel(`request-${index}`);
    expect(await service.extract(url, "request-0")).toMatchObject({ ok: true });
    expect(await service.extract(url, "request-128")).toMatchObject({ ok: false });
    await vi.advanceTimersByTimeAsync(60000);
    expect(await service.extract(url, "request-128")).toMatchObject({ ok: true });
  });

  it("places a 20-second deadline around fetch and conversion together", async () => {
    vi.useFakeTimers();
    const pending = deferred<EmojiImageFetchResult>();
    const service = createPageEmojiImageService({ fetchImage: vi.fn<typeof fetchEmojiImage>().mockReturnValue(pending.promise) });
    const response = service.extract(url, "one");
    await vi.advanceTimersByTimeAsync(20000);
    expect(await response).toMatchObject({ ok: false, reason: "network_error", error: "页面内表情图片下载超时。" });
    expect(vi.getTimerCount()).toBe(0);
    pending.resolve(success());
  });

  it("disposes all pending image requests", async () => {
    const pending = deferred<EmojiImageFetchResult>();
    const service = createPageEmojiImageService({ fetchImage: vi.fn<typeof fetchEmojiImage>().mockReturnValue(pending.promise) });
    const requests = [service.extract(url, "one"), service.extract(url, "two")];
    service.dispose();
    expect(await Promise.all(requests)).toEqual([expect.objectContaining({ ok: false }), expect.objectContaining({ ok: false })]);
    pending.resolve(success());
  });
});
