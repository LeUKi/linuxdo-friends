// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertCachedEmojiImageSender, getCachedEmojiImage } from "./cachedEmojiImage";

afterEach(() => vi.unstubAllGlobals());

const record = () => ({
  url: "https://linux.do/uploads/hugs.png?v=15", names: ["hugs"],
  contentType: "image/png", byteLength: 3, cachedAt: "2026-09-30T00:00:00.000Z",
  blob: new Blob([new Uint8Array([0, 128, 255])], { type: "image/png" })
});

describe("cached emoji image message bridge", () => {
  it.each(["chrome-extension", "moz-extension"])("accepts only this extension's pages and linux.do senders for %s", (scheme) => {
    vi.stubGlobal("chrome", { runtime: { id: "own-id", getURL: (path: string) => `${scheme}://own-origin/${path}` } });
    expect(() => assertCachedEmojiImageSender({ id: "own-id", url: `${scheme}://own-origin/options.html` })).not.toThrow();
    expect(() => assertCachedEmojiImageSender({ id: "own-id", url: "https://linux.do/t/topic/1" })).not.toThrow();
    expect(() => assertCachedEmojiImageSender({ id: "own-id", tab: { url: "https://linux.do/latest" } as chrome.tabs.Tab })).not.toThrow();
    for (const sender of [
      { id: "another", url: "https://linux.do/" },
      { url: "https://linux.do/" },
      { id: "own-id", url: `${scheme}://another-origin/options.html` },
      { id: "own-id", url: "https://linux.do.evil.example/" },
      { id: "own-id", url: "https://linux.do:8443/" },
      { id: "own-id", url: "https://user@linux.do/" },
      { id: "own-id", url: "https://evil.example/", tab: { url: "https://linux.do/" } as chrome.tabs.Tab },
      { id: "own-id" }
    ]) expect(() => assertCachedEmojiImageSender(sender)).toThrow("来源");
  });

  it("returns JSON-safe bytes and metadata while preserving the complete URI", async () => {
    const get = vi.fn(async () => record());
    const getEpoch = vi.fn(async () => 4);
    const entry = { name: "hugs", url: "https://linux.do/uploads/hugs.png?v=16" };
    const result = await getCachedEmojiImage(entry, { get, getEpoch });
    expect(result).toEqual({ found: true, cacheEpoch: 4, base64: "AID/", url: record().url, names: ["hugs"], byteLength: 3, contentType: "image/png", cachedAt: record().cachedAt });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(get).toHaveBeenCalledWith(entry);
    expect(getEpoch).toHaveBeenCalledTimes(2);
  });

  it("returns a miss without inventing an image", async () => {
    expect(await getCachedEmojiImage({ name: "unknown" }, { get: async () => undefined, getEpoch: async () => 2 })).toEqual({ found: false, cacheEpoch: 2 });
  });

  it("discards image bytes when a cache clear crosses a pending read", async () => {
    let finish!: (value: ReturnType<typeof record>) => void;
    let epoch = 4;
    const get = vi.fn(() => new Promise<ReturnType<typeof record>>((resolve) => { finish = resolve; }));
    const reading = getCachedEmojiImage({ name: "hugs" }, { get, getEpoch: async () => epoch });
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    epoch = 5;
    finish(record());
    expect(await reading).toEqual({ found: false, cacheEpoch: 5 });
  });

  it("discards bytes if clearing occurs while the Blob is encoded", async () => {
    let epoch = 1;
    const image = record();
    vi.spyOn(image.blob, "arrayBuffer").mockImplementation(async () => {
      epoch = 2;
      return new Uint8Array([0, 128, 255]).buffer;
    });
    expect(await getCachedEmojiImage({ name: "hugs" }, { get: async () => image, getEpoch: async () => epoch })).toEqual({ found: false, cacheEpoch: 2 });
  });

  it("fails corrupted records and storage errors without a fetch fallback", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(getCachedEmojiImage({ name: "hugs" }, { get: async () => ({ ...record(), byteLength: 9 }), getEpoch: async () => 1 })).rejects.toThrow("大小");
    await expect(getCachedEmojiImage({ name: "hugs" }, { get: async () => { throw new Error("storage unavailable"); }, getEpoch: async () => 1 })).rejects.toThrow("storage unavailable");
    expect(fetch).not.toHaveBeenCalled();
  });
});
