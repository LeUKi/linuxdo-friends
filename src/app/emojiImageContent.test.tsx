import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { EmojiText } from "./EmojiText";
import { EmojiImageProgressView, useEmojiImageProgress } from "./EmojiImageProgress";
import { markContentScriptContext } from "../storage/sessionStorageAdapter";
import { EMOJI_CATALOG_STORAGE_KEY } from "../storage/emojiCatalogStorage";
import { EMOJI_IMAGE_PROGRESS_KEY } from "../storage/emojiImageProgressStorage";
import { defaultEmojiImageProgress, type EmojiImageProgress } from "../domain/emojiImages";
import type { EmojiCatalogState } from "../domain/emojiCatalog";
import type { CachedEmojiImageResponse } from "../storage/emojiImageReader";

const { idbGet } = vi.hoisted(() => ({ idbGet: vi.fn() }));
vi.mock("../storage/emojiImageStorage", () => ({ emojiImageStore: { get: idbGet } }));
vi.mock("../domain/bundledEmoji", () => ({ getBundledEmojiByName: () => undefined, getBundledEmojiByUrl: () => undefined, bundledEmojiEntries: [] }));

type RuntimeListener = (message: unknown, sender: chrome.runtime.MessageSender) => unknown;
let root: Root;
let host: HTMLDivElement;
let listeners: Set<RuntimeListener>;
let progress: EmojiImageProgress;
let catalog: EmojiCatalogState;
let cached: Extract<CachedEmojiImageResponse, { found: true }> | undefined;
let chromeMock: ReturnType<typeof makeChrome>;
let revoked: Mock<(url: string) => void>;
let serial = 0;
let epoch = 100;
const uri = (version: number) => `https://linux.do/uploads/hugs.png?v=${version}`;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  markContentScriptContext();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  listeners = new Set();
  progress = { ...defaultEmojiImageProgress(), cacheEpoch: ++epoch, revision: 1 };
  catalog = { schemaVersion: 1, entries: [{ name: "hugs", url: uri(15), group: "custom" }] };
  cached = undefined;
  idbGet.mockReset().mockRejectedValue(new Error("The website IndexedDB must not be used."));
  chromeMock = makeChrome();
  vi.stubGlobal("chrome", chromeMock);
  revoked = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => `blob:content-emoji-${++serial}`);
    static revokeObjectURL = revoked;
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals();
});

function Summary() {
  const { progress } = useEmojiImageProgress();
  return <EmojiImageProgressView progress={progress} compact />;
}

async function broadcast(changes: Record<string, chrome.storage.StorageChange>) {
  await act(async () => {
    for (const listener of listeners) listener({ type: "emojiResourcesChanged", changes }, { id: "own-id" });
  });
}

function cache(version: number) {
  cached = { found: true, cacheEpoch: progress.cacheEpoch, base64: "aW1hZ2U=", url: uri(version),
    names: ["hugs"], contentType: "image/png", byteLength: 5, cachedAt: `2026-09-30T00:00:${version}.000Z` };
}

describe("mounted content-script emoji consumers with trusted-only local storage", () => {
  it("uses runtime directory/progress updates to replace stale images and clear active consumers", async () => {
    cache(15);
    await act(async () => root.render(<><p><EmojiText text="一:hugs:二" /></p><p><EmojiText text=":hugs:" /></p><Summary /></>));
    expect(host.querySelectorAll("img")).toHaveLength(2);
    expect(chromeMock.runtime.sendMessage.mock.calls.filter(([command]) => command.type === "getEmojiCatalog")).toHaveLength(1);
    const firstImage = host.querySelector("img")!.src;
    expect(firstImage).toMatch(/^blob:content-emoji-/);
    expect([...host.querySelectorAll("img")].every((image) => image.src === firstImage)).toBe(true);

    catalog = { ...catalog, entries: [{ name: "hugs", url: uri(16), group: "new group" }] };
    await broadcast({ [EMOJI_CATALOG_STORAGE_KEY]: { newValue: catalog }, linuxdoFriendsState: { newValue: { token: "ignored" } } });
    expect(host.querySelectorAll('.emoji-local-image[data-image-stale="true"]')).toHaveLength(2);
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({ type: "getCachedEmojiImage", name: "hugs", url: uri(16) });
    const staleImage = host.querySelector("img")!.src;

    cache(16);
    progress = { ...progress, revision: 2, phase: "downloading", total: 2, processed: 1, cached: 1, bytes: 5 };
    await broadcast({ [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: progress } });
    expect(host.querySelector("img")!.src).not.toBe(staleImage);
    expect(host.querySelectorAll('.emoji-local-image[data-image-stale="false"]')).toHaveLength(2);
    expect(host.querySelector("progress")?.value).toBe(1);
    expect(revoked).toHaveBeenCalledWith(staleImage);

    const latestImage = host.querySelector("img")!.src;
    cached = undefined;
    progress = { ...defaultEmojiImageProgress(), revision: 3, cacheEpoch: ++epoch, clearedEpoch: epoch, phase: "paused", pauseReason: "cleared", userPaused: true };
    await broadcast({ [EMOJI_IMAGE_PROGRESS_KEY]: { newValue: progress } });
    expect(host.querySelector("img")).toBeNull();
    expect(revoked).toHaveBeenCalledWith(latestImage);
    expect(host.textContent).toContain("一:hugs:二");
    expect(host.textContent).toContain("图片缓存已暂停");
    expect(chromeMock.storage.local.get).not.toHaveBeenCalled();
    expect(chromeMock.storage.onChanged.addListener).not.toHaveBeenCalled();
    expect(idbGet).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    expect(listeners.size).toBe(0);
  });

  it("handles removal/reset events without allowing the older progress epoch to keep a Blob alive", async () => {
    cache(15);
    await act(async () => root.render(<><EmojiText text="保留:hugs:" /><Summary /></>));
    const previousImage = host.querySelector("img")!.src;
    cached = undefined;
    await broadcast({ [EMOJI_IMAGE_PROGRESS_KEY]: { oldValue: progress } });
    expect(host.querySelector("img")).toBeNull();
    expect(revoked).toHaveBeenCalledWith(previousImage);
    expect(host.textContent).toContain("尚未缓存图片");
    await broadcast({ [EMOJI_CATALOG_STORAGE_KEY]: { oldValue: catalog } });
    expect(host.querySelector(".emoji-local-image")).toBeNull();
    expect(host.textContent).toContain("保留:hugs:");
    expect(chromeMock.storage.local.get).not.toHaveBeenCalled();
    expect(idbGet).not.toHaveBeenCalled();
  });
});

function makeChrome() {
  return {
    runtime: {
      id: "own-id", getURL: (path: string) => `chrome-extension://own-origin/${path}`,
      sendMessage: vi.fn(async (command: { type: string }) => {
        if (command.type === "getEmojiCatalog") return { ok: true, data: catalog };
        if (command.type === "getEmojiImageProgress") return { ok: true, data: progress };
        if (command.type === "getCachedEmojiImage") return { ok: true, data: cached ?? { found: false, cacheEpoch: progress.cacheEpoch } };
        return { ok: true, data: null };
      }),
      onMessage: {
        addListener: vi.fn((listener: RuntimeListener) => listeners.add(listener)),
        removeListener: vi.fn((listener: RuntimeListener) => listeners.delete(listener))
      }
    },
    storage: {
      local: { get: vi.fn(async () => { throw new Error("Access to storage is not allowed from this context."); }) },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() }
    }
  };
}
