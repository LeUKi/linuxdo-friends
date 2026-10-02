import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmojiByName, EmojiText, splitEmojiText } from "./EmojiText";
import { ActivityCardBody } from "./FeedActivityCard";
import { EmojiCatalogSettings, useEmojiCatalog } from "./EmojiCatalogSettings";
import { defaultEmojiImageProgress, type EmojiImageRecord } from "../domain/emojiImages";
import { refreshEmojiImageResources } from "./emojiImageResources";
import { EMOJI_CATALOG_STORAGE_KEY } from "../storage/emojiCatalogStorage";
import type { ActivityItem } from "../shared/types";

const { get, send, bundled } = vi.hoisted(() => ({
  get: vi.fn(), send: vi.fn(),
  bundled: ["heart", "+1", "bili_052", "piñata", "笑脸"].map((name) => ({ name, group: "emotion", url: `https://linux.do/images/emoji/${name}.png?v=15`, assetPath: `emoji/${name}.png` }))
}));
vi.mock("../messages/client", () => ({ sendCommand: send }));
vi.mock("../storage/emojiImageStorage", () => ({ emojiImageStore: { get } }));
vi.mock("../domain/bundledEmoji", () => ({
  bundledEmojiEntries: bundled,
  getBundledEmojiByName: (name: string) => bundled.find((entry) => entry.name === name),
  getBundledEmojiByUrl: (url: string) => bundled.find((entry) => entry.url === url)
}));

let host: HTMLDivElement, root: Root;
let listeners: Set<(changes: Record<string, chrome.storage.StorageChange>, area: string) => void>;
let revision = 100, epoch = 100;
const settle = async () => { await act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); }); };
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  listeners = new Set();
  get.mockReset().mockResolvedValue(undefined);
  send.mockReset().mockImplementation(async (command) => ({ ok: true, data: command.type === "getEmojiImageProgress" ? defaultEmojiImageProgress() : { schemaVersion: 1, entries: bundled } }));
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => `chrome-extension://test/${path}` },
    storage: { local: { get: async () => ({}) }, onChanged: { addListener: (listener: typeof listeners extends Set<infer L> ? L : never) => listeners.add(listener), removeListener: (listener: typeof listeners extends Set<infer L> ? L : never) => listeners.delete(listener) } }
  });
  refreshEmojiImageResources({ revision: ++revision, cacheEpoch: ++epoch });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("emoji text and activity rendering", () => {
  it("recognizes complete adjacent aliases without guessing unknown names or replacing Unicode emoji", () => {
    const names = new Map(bundled.map((entry) => [entry.name, entry]));
    expect(splitEmojiText("中文:+1::piñata: :bili_052: :笑脸: :unknown: hugs 🤗", names)).toEqual([
      { text: "中文" }, { name: "+1" }, { name: "piñata" }, { text: " " }, { name: "bili_052" }, { text: " " }, { name: "笑脸" }, { text: " :unknown: hugs 🤗" }
    ]);
    expect(splitEmojiText(":heart :heart: tail:", names)).toEqual([{ text: ":heart " }, { name: "heart" }, { text: " tail:" }]);
  });

  it.each(["topic", "reply", "boost", "reaction", "like"] as const)("renders %s content using display text while preserving links and source fields", async (kind) => {
    const item: ActivityItem = { id: "fixture", username: "neo", kind, title: "原标题", topicTitle: "原标题", excerpt: "原摘要", boostText: "原附言", reactionValue: "heart", url: "/t/topic/123/4", displayText: { topicTitle: "标题 :heart:", excerpt: "摘要 :+1:", boostText: "附言 :bili_052:" } };
    const before = structuredClone(item);
    const open = vi.fn((event: React.MouseEvent<HTMLAnchorElement>) => event.preventDefault());
    await act(async () => root.render(<ActivityCardBody item={item} onOpenActivityLink={open} />));
    expect(host.querySelectorAll("img")).toHaveLength(kind === "boost" || kind === "reaction" ? 3 : 2);
    expect(host.textContent).toContain("摘要 ");
    expect(host.textContent).not.toContain("原摘要");
    expect(host.querySelector("img")?.getAttribute("src")).toMatch(/^chrome-extension:/);
    const link = host.querySelector<HTMLAnchorElement>(".feed-context-link, .feed-title")!;
    expect(link.href).toBe("https://linux.do/t/topic/123/4");
    await act(async () => link.click());
    expect(open).toHaveBeenCalledOnce();
    expect(item).toEqual(before);
    expect(get).not.toHaveBeenCalled();
  });

  it("keeps unknown shortcodes and missing reaction names readable", async () => {
    await act(async () => root.render(<><EmojiText text="旧内容 :heart: :not_found: 🤗" /><EmojiByName name="not_found" variant="reaction" /></>));
    expect(host.querySelectorAll("img")).toHaveLength(1);
    expect(host.textContent).toContain(":not_found: 🤗not_found");
    expect(host.querySelector('[data-image-status="missing"]')?.getAttribute("title")).toContain("not_found");
  });

  it("shares the directory load with settings and keeps a named image accessible once", async () => {
    function Settings() { return <EmojiCatalogSettings {...useEmojiCatalog()} />; }
    await act(async () => root.render(<><Settings /><EmojiText text=":heart::+1:" /><EmojiByName name="heart" showName label='"heart"' /></>));
    expect(send.mock.calls.filter(([command]) => command.type === "getEmojiCatalog")).toHaveLength(1);
    expect(host.querySelector(".emoji-named img")?.getAttribute("alt")).toBe("");
    expect(host.querySelector(".emoji-named [aria-hidden=true]")).not.toBeNull();
    expect(host.querySelector(".emoji-name-label")?.textContent).toBe('"heart"');
    await act(async () => root.render(null));
    expect(listeners.size).toBe(0);
  });

  it("updates an open name after a directory version change and switches to the arriving cached file", async () => {
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:new-heart");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    await act(async () => root.render(<EmojiText text=":heart:" />));
    const entry = { ...bundled[0], url: "https://linux.do/images/emoji/heart.png?v=16" };
    await act(async () => {
      for (const listener of listeners) listener({ [EMOJI_CATALOG_STORAGE_KEY]: { newValue: { schemaVersion: 1, entries: [entry], lastSuccessAt: "2026-09-30T00:00:00Z" } } }, "local");
    });
    expect(host.querySelector(".is-stale")).not.toBeNull();
    const record: EmojiImageRecord = { url: entry.url, blob: new Blob(["image"]), byteLength: 5, contentType: "image/png", cachedAt: "2026-09-30T00:00:00Z", names: [entry.name] };
    get.mockResolvedValue(record);
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: epoch }));
    expect(host.querySelector("img")?.src).toBe("blob:new-heart");
    expect(host.querySelector(".is-stale")).toBeNull();
    expect(create).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    expect(revoke).toHaveBeenCalledWith("blob:new-heart");
  });

  it("defers image acquisition until content approaches the viewport", async () => {
    let seen!: IntersectionObserverCallback;
    const disconnect = vi.fn();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: IntersectionObserverCallback) { seen = callback; }
      observe() {} disconnect = disconnect;
    });
    await act(async () => root.render(<EmojiByName name="missing-image" />));
    expect(get).not.toHaveBeenCalled();
    await act(async () => seen([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    await settle();
    expect(get).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalled();
  });
});
