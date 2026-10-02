import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { EmojiImage } from "./EmojiImage";
import { acquireEmojiImage, refreshEmojiImageResources } from "./emojiImageResources";
import { defaultEmojiImageProgress, type EmojiImageRecord } from "../domain/emojiImages";
import { EMOJI_IMAGE_PROGRESS_KEY } from "../storage/emojiImageProgressStorage";
const { get, byName, byUrl } = vi.hoisted(() => ({ get: vi.fn(), byName: vi.fn(), byUrl: vi.fn() }));
vi.mock("../storage/emojiImageStorage", () => ({ emojiImageStore: { get } }));
vi.mock("../domain/bundledEmoji", () => ({ getBundledEmojiByName: byName, getBundledEmojiByUrl: byUrl }));
const bundled = { name: "heart", url: "https://linux.do/images/emoji/heart.png?v=15", group: "emotion", assetPath: "emoji/heart.png", sha256: "a", byteLength: 3 };
const updated = { ...bundled, url: "https://linux.do/images/emoji/heart.png?v=16" };
const record = (url = updated.url): EmojiImageRecord => ({ url, names: ["heart"], blob: new Blob(["png"]), contentType: "image/png", byteLength: 3, cachedAt: "2026-09-29T00:00:00Z" });
let host: HTMLDivElement, root: Root;
let revision = 10000, epoch = 10000;
let revoked: Mock<(url: string) => void>, created: Mock<() => string>;
const settle = async () => { await act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); }); };
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  get.mockReset().mockResolvedValue(undefined); byName.mockReset().mockReturnValue(bundled);
  byUrl.mockReset().mockImplementation((url) => url === bundled.url ? bundled : undefined);
  let id = 0; created = vi.fn(() => `blob:download-${++id}`); revoked = vi.fn();
  vi.stubGlobal("URL", class extends URL { static createObjectURL() { return created(); } static revokeObjectURL(url: string) { revoked(url); } });
  vi.stubGlobal("chrome", { runtime: { getURL: (path: string) => `chrome-extension://test/${path}` } });
  refreshEmojiImageResources({ revision: ++revision, cacheEpoch: ++epoch });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("bundled and downloaded emoji resolution", () => {
  it("uses an exact bundled URI without opening IndexedDB or creating a Blob URL", async () => {
    await act(async () => root.render(<EmojiImage entry={bundled} />));
    expect(host.querySelector("img")?.src).toBe("chrome-extension://test/emoji/heart.png");
    expect(host.querySelector(".is-stale")).toBeNull();
    expect(get).not.toHaveBeenCalled(); expect(created).not.toHaveBeenCalled();
    await act(async () => root.render(null)); expect(revoked).not.toHaveBeenCalled();
  });

  it("marks same-name bundled fallback as old and automatically replaces it with the exact new file", async () => {
    await act(async () => root.render(<EmojiImage entry={updated} />));
    expect(host.querySelector(".is-stale")?.getAttribute("data-image-origin")).toBe("bundled");
    expect(host.textContent).not.toContain("未缓存");
    get.mockResolvedValue(record());
    await act(async () => refreshEmojiImageResources({ phase: "downloading", revision: ++revision, cacheEpoch: epoch }));
    expect(host.querySelector("img")?.src).toBe("blob:download-1");
    expect(host.querySelector(".is-stale")).toBeNull();
  });

  it("prefers a same-name old downloaded file over the bundled fallback and describes paused updates", async () => {
    get.mockResolvedValue(record("https://linux.do/images/emoji/heart.png?v=15.5"));
    await act(async () => root.render(<EmojiImage entry={updated} />));
    expect(host.querySelector(".is-stale")?.getAttribute("data-image-origin")).toBe("cache");
    await act(async () => refreshEmojiImageResources({ phase: "paused", lastError: "等待站点恢复", revision: ++revision, cacheEpoch: epoch }));
    expect(host.querySelector("[title]")?.getAttribute("title")).toContain("更新已暂停");
    expect(host.querySelector("img")?.src).toBe("blob:download-1");
  });

  it("retains bundled fallback when IndexedDB is unavailable and does not claim an unknown version is old", async () => {
    get.mockRejectedValue(new Error("unavailable"));
    await act(async () => root.render(<EmojiImage entry={{ name: "heart" }} />));
    expect(host.querySelector("img")?.src).toContain("chrome-extension:");
    expect(host.querySelector(".is-stale")).toBeNull();
  });

  it("falls back to downloaded data if an exact bundled asset cannot be decoded", async () => {
    get.mockResolvedValue(record(bundled.url));
    await act(async () => root.render(<EmojiImage entry={bundled} />));
    await act(async () => host.querySelector("img")!.dispatchEvent(new Event("error")));
    expect(host.querySelector("img")?.src).toBe("blob:download-1");
    expect(host.querySelector(".is-stale")).toBeNull();
  });

  it("does not resurrect a cleared download from a pending lookup while an old bundled image is visible", async () => {
    let release!: (value: EmojiImageRecord) => void;
    get.mockReturnValueOnce(new Promise<EmojiImageRecord>((resolve) => { release = resolve; })).mockResolvedValue(undefined);
    await act(async () => root.render(<EmojiImage entry={updated} />));
    expect(host.querySelector(".is-stale")).not.toBeNull();
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: ++epoch, clearedEpoch: epoch, phase: "paused" }));
    await act(async () => release(record()));
    expect(created).not.toHaveBeenCalled();
    expect(host.querySelector("img")?.src).toContain("chrome-extension:");
  });

  it("keeps the current downloaded image during a task epoch change instead of flashing an old bundled version", async () => {
    get.mockResolvedValue(record());
    await act(async () => root.render(<EmojiImage entry={updated} />));
    let finish!: (value: EmojiImageRecord) => void;
    get.mockReturnValueOnce(new Promise<EmojiImageRecord>((resolve) => { finish = resolve; }));
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: ++epoch, phase: "paused" }));
    expect(host.querySelector("img")?.src).toBe("blob:download-1");
    expect(host.querySelector(".is-stale")).toBeNull();
    expect(revoked).not.toHaveBeenCalled();
    await act(async () => finish(record()));
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("rejects older progress snapshots received after a newer storage notification", async () => {
    await act(async () => root.render(<EmojiImage entry={updated} />));
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: epoch, phase: "paused", lastError: "当前错误" }));
    await act(async () => refreshEmojiImageResources({ revision: revision - 1, cacheEpoch: epoch, phase: "paused", lastError: "过期错误" }));
    expect(host.querySelector("[title]")?.getAttribute("title")).toContain("当前错误");
    expect(host.querySelector("[title]")?.getAttribute("title")).not.toContain("过期错误");
  });

  it("listens for cross-page cache notifications without requiring the settings progress component", async () => {
    const listeners = new Set<(changes: Record<string, chrome.storage.StorageChange>, area: string) => void>();
    vi.stubGlobal("chrome", { runtime: { getURL: (path: string) => `chrome-extension://test/${path}` }, storage: { local: { get: async () => ({ [EMOJI_IMAGE_PROGRESS_KEY]: { ...defaultEmojiImageProgress(), revision, cacheEpoch: epoch } }) }, onChanged: { addListener: (fn: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void) => listeners.add(fn), removeListener: (fn: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void) => listeners.delete(fn) } } });
    const lease = acquireEmojiImage(updated, () => undefined);
    await settle(); expect(lease.getSnapshot().stale).toBe(true); expect(listeners.size).toBe(1);
    get.mockResolvedValue(record());
    for (const listener of listeners) listener({ [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: { ...defaultEmojiImageProgress(), revision: ++revision, cacheEpoch: epoch } } }, "local");
    await settle(); expect(lease.getSnapshot()).toMatchObject({ stale: false, origin: "cache" });
    lease.release(); expect(listeners.size).toBe(0);
  });
});
