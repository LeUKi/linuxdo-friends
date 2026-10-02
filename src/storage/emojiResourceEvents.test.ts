import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMOJI_CATALOG_STORAGE_KEY } from "./emojiCatalogStorage";
import { EMOJI_IMAGE_PROGRESS_KEY } from "./emojiImageProgressStorage";

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

const catalogChange = { newValue: { schemaVersion: 1, entries: [{ name: "hugs", group: "custom" }] } };
const progressChange = { newValue: { cacheEpoch: 2, revision: 3, clearedEpoch: 2, phase: "paused" } };
const allowedChanges = { [EMOJI_CATALOG_STORAGE_KEY]: catalogChange, [EMOJI_IMAGE_PROGRESS_KEY]: progressChange };

describe("emoji resource event boundary", () => {
  it("loads extension progress directly and content progress only through the background", async () => {
    const chrome = stubChrome();
    const progress = { schemaVersion: 1, cacheEpoch: 2, revision: 3, phase: "paused", userPaused: true };
    chrome.storage.local.get.mockResolvedValueOnce({ [EMOJI_IMAGE_PROGRESS_KEY]: progress });
    const { loadEmojiImageProgressForSurface } = await import("./emojiResourceEvents");
    expect(await loadEmojiImageProgressForSurface()).toMatchObject(progress);
    expect(chrome.storage.local.get).toHaveBeenCalledExactlyOnceWith(EMOJI_IMAGE_PROGRESS_KEY);
    const { markContentScriptContext } = await import("./sessionStorageAdapter");
    markContentScriptContext();
    chrome.runtime.sendMessage.mockResolvedValueOnce({ ok: true, data: progress });
    expect(await loadEmojiImageProgressForSurface()).toMatchObject(progress);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({ type: "getEmojiImageProgress" });
    expect(chrome.storage.local.get).toHaveBeenCalledTimes(1);
    chrome.runtime.sendMessage.mockResolvedValueOnce({ ok: false, error: "background unavailable" });
    await expect(loadEmojiImageProgressForSurface()).rejects.toThrow("background unavailable");
    expect(chrome.storage.local.get).toHaveBeenCalledTimes(1);
  });

  it("uses extension storage events and delivers only directory/progress local changes", async () => {
    const chrome = stubChrome();
    const { addEmojiResourceChangeListener } = await import("./emojiResourceEvents");
    const listener = vi.fn();
    const dispose = addEmojiResourceChangeListener(listener);
    const onChanged = chrome.storage.onChanged.addListener.mock.calls[0][0];
    onChanged({ ...allowedChanges, linuxdoFriendsState: { newValue: { secret: "private" } } }, "local");
    expect(listener).toHaveBeenCalledExactlyOnceWith(allowedChanges, "local");
    onChanged(allowedChanges, "session");
    onChanged({ linuxdoFriendsCloudAuth: { newValue: "private" } }, "local");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(chrome.runtime.onMessage.addListener).not.toHaveBeenCalled();
    dispose();
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledWith(onChanged);
  });

  it("subscribes through runtime without reading or subscribing to trusted local storage", async () => {
    const chrome = stubChrome();
    const { markContentScriptContext } = await import("./sessionStorageAdapter");
    markContentScriptContext();
    const { addEmojiResourceChangeListener } = await import("./emojiResourceEvents");
    const listener = vi.fn();
    const dispose = addEmojiResourceChangeListener(listener);
    const onMessage = chrome.runtime.onMessage.addListener.mock.calls[0][0];
    onMessage({ type: "emojiResourcesChanged", changes: { ...allowedChanges, linuxdoFriendsCloudAuth: { newValue: "secret" } } }, { id: "own-id" });
    expect(listener).toHaveBeenCalledExactlyOnceWith(allowedChanges, "local");
    expect(chrome.storage.local.get).not.toHaveBeenCalled();
    expect(chrome.storage.onChanged.addListener).not.toHaveBeenCalled();
    expect(chrome.storage.local.setAccessLevel).not.toHaveBeenCalled();
    dispose();
    expect(chrome.runtime.onMessage.removeListener).toHaveBeenCalledWith(onMessage);
  });

  it("preserves directory deletion and cache-clear events for content consumers", async () => {
    const chrome = stubChrome();
    const { markContentScriptContext } = await import("./sessionStorageAdapter");
    markContentScriptContext();
    const { addEmojiResourceChangeListener } = await import("./emojiResourceEvents");
    const listener = vi.fn();
    addEmojiResourceChangeListener(listener);
    const onMessage = chrome.runtime.onMessage.addListener.mock.calls[0][0];
    const changes = { [EMOJI_CATALOG_STORAGE_KEY]: { oldValue: catalogChange.newValue }, [EMOJI_IMAGE_PROGRESS_KEY]: progressChange };
    onMessage({ type: "emojiResourcesChanged", changes }, { id: "own-id", url: "chrome-extension://own-origin/service-worker.js" });
    expect(listener).toHaveBeenCalledExactlyOnceWith(changes, "local");
  });

  it("rejects other runtime sources, malformed payloads, and unrelated storage keys", async () => {
    const chrome = stubChrome();
    const { markContentScriptContext } = await import("./sessionStorageAdapter");
    markContentScriptContext();
    const { addEmojiResourceChangeListener } = await import("./emojiResourceEvents");
    const listener = vi.fn();
    addEmojiResourceChangeListener(listener);
    const onMessage = chrome.runtime.onMessage.addListener.mock.calls[0][0];
    for (const sender of [undefined, {}, { id: "foreign" }, { id: "own-id", tab: { id: 1 } }, { id: "own-id", url: "https://linux.do/" }, { id: "own-id", url: "chrome-extension://another-origin/service-worker.js" }]) {
      onMessage({ type: "emojiResourcesChanged", changes: allowedChanges }, sender);
    }
    for (const changes of [null, [], "invalid", { linuxdoFriendsState: { newValue: "secret" } }, { [EMOJI_CATALOG_STORAGE_KEY]: 1 }, { [EMOJI_IMAGE_PROGRESS_KEY]: {} }]) {
      onMessage({ type: "emojiResourcesChanged", changes }, { id: "own-id" });
    }
    onMessage({ type: "sessionStorageChanged", changes: allowedChanges }, { id: "own-id" });
    expect(listener).not.toHaveBeenCalled();
  });
});

function stubChrome() {
  const chrome = {
    runtime: {
      id: "own-id",
      sendMessage: vi.fn(),
      getURL: (path: string) => `chrome-extension://own-origin/${path}`,
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() }
    },
    storage: {
      local: { get: vi.fn(async (): Promise<Record<string, unknown>> => { throw new Error("Access to storage is not allowed from this context."); }), setAccessLevel: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() }
    }
  };
  vi.stubGlobal("chrome", chrome);
  return chrome;
}
