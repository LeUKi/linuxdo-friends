import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultEmojiImageProgress, type EmojiImageProgress } from "../domain/emojiImages";
import { EMOJI_IMAGE_PROGRESS_KEY } from "../storage/emojiImageProgressStorage";
import { emptyEmojiCatalog } from "../domain/emojiCatalog";
import { EmojiCatalogSettings } from "./EmojiCatalogSettings";
import { EmojiImageProgressView, useEmojiImageProgress } from "./EmojiImageProgress";
import { EmojiImage } from "./EmojiImage";

const { send, get, localRead } = vi.hoisted(() => ({ send: vi.fn(), get: vi.fn(), localRead: vi.fn() }));
vi.mock("../messages/client", () => ({ sendCommand: send }));
vi.mock("../storage/emojiImageStorage", () => ({ emojiImageStore: { get } }));
vi.mock("../domain/bundledEmoji", () => ({ getBundledEmojiByName: () => undefined, getBundledEmojiByUrl: () => undefined, bundledEmojiEntries: [] }));
let host: HTMLDivElement;
let root: Root;
let listeners: Set<(changes: Record<string, chrome.storage.StorageChange>, area: string) => void>;
let progress: EmojiImageProgress;
let revision = 1000;
let epoch = 1000;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  listeners = new Set();
  progress = { ...defaultEmojiImageProgress(), revision: ++revision, cacheEpoch: ++epoch };
  get.mockReset().mockResolvedValue(undefined);
  localRead.mockReset().mockImplementation(async () => ({ [EMOJI_IMAGE_PROGRESS_KEY]: progress }));
  send.mockReset().mockImplementation(async (command: { type: string }) => {
    if (command.type === "getEmojiImageProgress") return { ok: true, data: progress };
    return { ok: true, data: { ...progress, revision: ++revision } };
  });
  vi.stubGlobal("chrome", { storage: { local: { get: localRead }, onChanged: { addListener: (listener: typeof listeners extends Set<infer T> ? T : never) => listeners.add(listener), removeListener: (listener: typeof listeners extends Set<infer T> ? T : never) => listeners.delete(listener) } } });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function emit(patch: Partial<EmojiImageProgress>) {
  progress = { ...progress, ...patch, revision: ++revision };
  await act(async () => { for (const listener of listeners) listener({ [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: progress } }, "local"); });
}
function button(text: string) {
  const result = [...host.querySelectorAll("button")].find((element) => element.textContent === text);
  if (!result) throw new Error(`Missing button: ${text}`);
  return result;
}
async function card() { await act(async () => root.render(<EmojiCatalogSettings catalog={{ ...emptyEmojiCatalog(), entries: [{ name: "hugs", group: "custom" }] }} busy={false} message={undefined} refresh={async () => undefined} />)); }

describe("emoji image progress", () => {
  it("shares one subscription between settings and the visual editor summary", async () => {
    function Summary() { const state = useEmojiImageProgress(); return <EmojiImageProgressView progress={state.progress} compact />; }
    await act(async () => root.render(<><Summary /><Summary /></>));
    expect(localRead).toHaveBeenCalledExactlyOnceWith(EMOJI_IMAGE_PROGRESS_KEY);
    expect(send).not.toHaveBeenCalled();
    expect(listeners.size).toBe(1);
    await emit({ phase: "downloading", total: 10, processed: 4, cached: 3, failed: 1, downloaded: 2, reused: 1, bytes: 2048 });
    expect([...host.querySelectorAll("progress")].map((element) => element.value)).toEqual([4, 4]);
    expect(host.textContent).toContain("可用 3 · 复用 1 · 新下载 2 · 失败 1 · 下载占用 2.0 KB");
    await act(async () => root.render(null));
    expect(listeners.size).toBe(0);
  });

  it("shows preparation, partial completion and all four task controls without clearing the catalog", async () => {
    await card();
    await act(async () => button("缓存图片").click());
    expect(send).toHaveBeenLastCalledWith({ type: "startEmojiImageCache" });
    await emit({ phase: "catalog" });
    expect(host.querySelector("progress")?.hasAttribute("value")).toBe(false);
    await emit({ phase: "downloading", total: 5, processed: 2, cached: 2 });
    await act(async () => button("暂停缓存").click());
    expect(send).toHaveBeenLastCalledWith({ type: "pauseEmojiImageCache" });
    await emit({ phase: "paused", pauseReason: "user", userPaused: true });
    await act(async () => button("继续缓存").click());
    expect(send).toHaveBeenLastCalledWith({ type: "startEmojiImageCache" });
    await emit({ phase: "partial", total: 5, processed: 5, failed: 1, cached: 4, failures: [{ url: "https://linux.do/missing.png", message: "HTTP 404" }] });
    expect(host.textContent).toContain("图片缓存部分完成");
    expect(host.textContent).not.toContain("图片缓存完成");
    expect(host.textContent).toContain("HTTP 404");
    await act(async () => button("重试失败图片").click());
    expect(send).toHaveBeenLastCalledWith({ type: "retryEmojiImageCache" });
    await act(async () => button("清空图片").click());
    expect(send).toHaveBeenLastCalledWith({ type: "clearEmojiImageCache" });
    expect(host.textContent).toContain("1 个表情");
  });

  it("separates bundled assets from dynamic download progress and disk usage", async () => {
    await card();
    await emit({ phase: "complete", bundled: 2366, total: 0, cached: 0, bytes: 0 });
    expect(host.textContent).toContain("内置图片已就绪");
    expect(host.textContent).toContain("内置 2366 个");
    expect(host.textContent).toContain("无需额外下载");
    expect(host.textContent).toContain("下载占用 0 B");
    expect(host.querySelector("progress")).toBeNull();
    await emit({ phase: "downloading", bundled: 2366, total: 2, processed: 1, cached: 1, downloaded: 1, bytes: 1024 });
    expect(host.querySelector("progress")?.max).toBe(2);
    expect(host.textContent).toContain("额外图片 1 / 2");
    expect(host.textContent).toContain("下载占用 1.0 KB");
  });

  it("does not let a slow initial response overwrite a newer storage notification", async () => {
    let resolve!: (value: unknown) => void;
    localRead.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await card();
    await emit({ phase: "downloading", total: 20, processed: 10 });
    await act(async () => resolve({ [EMOJI_IMAGE_PROGRESS_KEY]: defaultEmojiImageProgress() }));
    expect(host.querySelector("progress")?.value).toBe(10);
  });

  it("keeps the current progress and reports a failed control request", async () => {
    await card();
    await emit({ phase: "partial", total: 3, processed: 3, cached: 2, failed: 1 });
    send.mockResolvedValueOnce({ ok: false, error: "暂时无法读取缓存存储" });
    await act(async () => button("重试失败图片").click());
    expect(host.textContent).toContain("暂时无法读取缓存存储");
    expect(host.textContent).toContain("图片缓存部分完成");
    expect(host.querySelector("progress")?.value).toBe(3);
    expect(button("重试失败图片").disabled).toBe(false);
  });

  it("refreshes a mounted local image when a task progress notification arrives", async () => {
    const revoked = vi.fn();
    vi.stubGlobal("URL", class extends URL { static createObjectURL = vi.fn(() => "blob:progress-image"); static revokeObjectURL = revoked; });
    function View() { const { progress } = useEmojiImageProgress(); return <><EmojiImageProgressView progress={progress} compact /><EmojiImage entry={{ name: "hugs", url: "https://linux.do/hugs.png" }} /></>; }
    await act(async () => root.render(<View />));
    expect(host.querySelector("img")).toBeNull();
    get.mockResolvedValue({ url: "https://linux.do/hugs.png", cachedAt: "now", byteLength: 5, contentType: "image/png", blob: new Blob(["image"]), names: ["hugs"] });
    await emit({ phase: "downloading", total: 5, processed: 1, cached: 1 });
    expect(host.querySelector("img")?.src).toBe("blob:progress-image");
    get.mockResolvedValue(undefined);
    await emit({ phase: "paused", pauseReason: "cleared", cacheEpoch: ++epoch, clearedEpoch: epoch });
    expect(host.querySelector("img")).toBeNull();
    expect(revoked).toHaveBeenCalledWith("blob:progress-image");
    expect(host.textContent).toContain("表情名称目录仍保留");
  });
});
