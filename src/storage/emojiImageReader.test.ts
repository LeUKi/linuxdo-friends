// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("./emojiImageStorage", () => ({ emojiImageStore: { get } }));

beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); });
afterEach(() => vi.unstubAllGlobals());

const payload = () => ({
  found: true, cacheEpoch: 7, base64: "AID/", url: "https://linux.do/uploads/hugs.png?v=15",
  names: ["hugs"], contentType: "image/png", byteLength: 3, cachedAt: "2026-09-30T00:00:00.000Z"
});

describe("emoji image storage origin adapter", () => {
  it("keeps extension-page reads in IndexedDB", async () => {
    const entry = { name: "hugs", url: payload().url };
    const image = { blob: new Blob(["image"]) };
    get.mockResolvedValueOnce(image);
    const sendMessage = vi.fn();
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    const { readEmojiImage } = await import("./emojiImageReader");
    expect(await readEmojiImage(entry)).toBe(image);
    expect(get).toHaveBeenCalledWith(entry);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("rebuilds the extension's cached Blob from a JSON-safe content-script response", async () => {
    const sendMessage = vi.fn(async () => JSON.parse(JSON.stringify({ ok: true, data: payload() })));
    const readEmojiImage = await contentReader(sendMessage);
    const result = await readEmojiImage({ name: "hugs", url: "https://linux.do/uploads/hugs.png?v=16" });
    expect(result).toMatchObject({ url: payload().url, cacheEpoch: 7, byteLength: 3, names: ["hugs"], contentType: "image/png" });
    expect([...new Uint8Array(await result!.blob.arrayBuffer())]).toEqual([0, 128, 255]);
    expect(result!.blob.type).toBe("image/png");
    expect(sendMessage).toHaveBeenCalledWith({ type: "getCachedEmojiImage", name: "hugs", url: "https://linux.do/uploads/hugs.png?v=16" });
    expect(get).not.toHaveBeenCalled();
  });

  it("preserves missing and failed reads without a local-origin or network fallback", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const sendMessage = vi.fn().mockResolvedValueOnce({ ok: true, data: { found: false, cacheEpoch: 8 } }).mockResolvedValueOnce({ ok: false, error: "storage unavailable" });
    const readEmojiImage = await contentReader(sendMessage);
    expect(await readEmojiImage({ name: "unknown" })).toBeUndefined();
    await expect(readEmojiImage({ name: "unknown" })).rejects.toThrow("storage unavailable");
    expect(sendMessage).toHaveBeenCalledWith({ type: "getCachedEmojiImage", name: "unknown" });
    expect(get).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { cacheEpoch: -1 }, { url: "https://evil.example/a.png" }, { contentType: "text/html" },
    { byteLength: 0 }, { byteLength: 9 }, { base64: "!!!!" }, { base64: "AA==" },
    { cachedAt: "not a date" }, { names: [12] }, { found: "yes" }
  ])("rejects a malformed bridge response: %j", async (invalid) => {
    const readEmojiImage = await contentReader(vi.fn(async () => ({ ok: true, data: { ...payload(), ...invalid } })));
    await expect(readEmojiImage({ name: "hugs" })).rejects.toThrow("响应无效");
    expect(get).not.toHaveBeenCalled();
  });
});

async function contentReader(sendMessage: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("chrome", { runtime: { sendMessage } });
  const { markContentScriptContext } = await import("./sessionStorageAdapter");
  markContentScriptContext();
  return (await import("./emojiImageReader")).readEmojiImage;
}
