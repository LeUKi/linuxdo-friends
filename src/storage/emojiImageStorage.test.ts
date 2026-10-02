// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmojiImageRecord } from "../domain/emojiImages";
import { createEmojiImageStore, EMOJI_IMAGE_DB_NAME } from "./emojiImageStorage";

afterEach(() => { vi.unstubAllGlobals(); });

const record = (): EmojiImageRecord => ({ url: "https://linux.do/a.png", blob: new Blob(["image bytes"], { type: "image/png" }), byteLength: 11, contentType: "image/png", names: ["hugs"], cachedAt: "2026-09-29T00:00:00.000Z" });

describe("persistent emoji image store availability and input boundaries", () => {
  it("reports unavailable IndexedDB instead of pretending to persist", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const store = createEmojiImageStore();
    await expect(store.getEpoch()).rejects.toThrow("IndexedDB");
    await expect(store.beginBatch()).rejects.toThrow("IndexedDB");
    await expect(store.inventory()).rejects.toThrow("IndexedDB");
    await expect(store.get({ name: "hugs" })).rejects.toThrow("IndexedDB");
    await expect(store.put(record(), 1)).rejects.toThrow("IndexedDB");
    await expect(store.link("https://linux.do/a.png", ["hugs"], 1)).rejects.toThrow("IndexedDB");
    await expect(store.prune([], 1)).rejects.toThrow("IndexedDB");
    await expect(store.clear()).rejects.toThrow("IndexedDB");
  });

  it("rejects unsafe URLs and invalid records before opening the database", async () => {
    const open = vi.fn();
    const store = createEmojiImageStore({ open } as unknown as IDBFactory);
    await expect(store.put({ ...record(), url: "https://evil.example/a.png" }, 1)).rejects.toThrow("HTTPS");
    await expect(store.put({ ...record(), blob: new Blob([]) }, 1)).rejects.toThrow("非空");
    await expect(store.put({ ...record(), contentType: "image/svg+xml" }, 1)).rejects.toThrow("类型");
    await expect(store.put({ ...record(), cachedAt: "invalid" }, 1)).rejects.toThrow("时间");
    await expect(store.put({ ...record(), names: [" "] }, 1)).rejects.toThrow("名称");
    await expect(store.link("https://evil.example/a.png", ["hugs"], 1)).rejects.toThrow("HTTPS");
    await expect(store.prune(["https://evil.example/a.png"], 1)).rejects.toThrow("HTTPS");
    expect(open).not.toHaveBeenCalled();
  });

  it("retries database open after an error instead of caching a rejected connection", async () => {
    const first = {} as IDBOpenDBRequest;
    const second = {} as IDBOpenDBRequest;
    const open = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const store = createEmojiImageStore({ open } as unknown as IDBFactory);
    const firstResult = store.inventory();
    Object.assign(first, { error: new Error("disk busy") });
    first.onerror?.call(first, new Event("error"));
    await expect(firstResult).rejects.toThrow("disk busy");
    const nextResult = store.inventory();
    Object.assign(second, { error: new Error("disk full") });
    second.onerror?.call(second, new Event("error"));
    await expect(nextResult).rejects.toThrow("disk full");
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith(EMOJI_IMAGE_DB_NAME, 1);
  });

  it("reports a blocked upgrade and closes its late connection", async () => {
    const request = {} as IDBOpenDBRequest;
    const close = vi.fn();
    const store = createEmojiImageStore({ open: vi.fn(() => request) } as unknown as IDBFactory);
    const result = store.inventory();
    request.onblocked?.call(request, new Event("blocked") as IDBVersionChangeEvent);
    await expect(result).rejects.toThrow("旧的扩展页面");
    Object.assign(request, { result: { close } });
    request.onsuccess?.call(request, new Event("success"));
    expect(close).toHaveBeenCalledTimes(1);
  });
});
