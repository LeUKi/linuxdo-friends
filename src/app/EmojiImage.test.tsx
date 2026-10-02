import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { closeCompletion, CompletionContext, startCompletion, type CompletionInfo } from "@codemirror/autocomplete";
import type { EmojiImageRecord } from "../domain/emojiImages";
import { EmojiImage } from "./EmojiImage";
import { DredgeExpressionCodeEditor, dredgeCompletions } from "./DredgeExpressionCodeEditor";
import { acquireEmojiImage, createEmojiImageDom, refreshEmojiImageResources } from "./emojiImageResources";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../storage/emojiImageStorage", () => ({ emojiImageStore: { get } }));
vi.mock("../domain/bundledEmoji", () => ({ getBundledEmojiByName: () => undefined, getBundledEmojiByUrl: () => undefined, bundledEmojiEntries: [] }));
let root: Root;
let host: HTMLDivElement;
let created: Mock<() => string>;
let revoked: Mock<(url: string) => void>;
let revision = 100;
let epoch = 100;
const entry = { name: "hugs", url: "https://linux.do/hugs.png", group: "custom" };
function record(url = entry.url, cachedAt = "2026-10-01T00:00:00.000Z"): EmojiImageRecord {
  return { url, cachedAt, blob: new Blob(["local-image"], { type: "image/png" }), contentType: "image/png", byteLength: 11, names: ["hugs", "hug-alias"] };
}
async function settle() { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); }
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  get.mockReset().mockResolvedValue(undefined);
  let serial = 0;
  created = vi.fn(() => `blob:local-image-${++serial}`);
  revoked = vi.fn();
  vi.stubGlobal("URL", class extends URL { static createObjectURL(_blob: Blob | MediaSource): string { return created() as string; } static revokeObjectURL(url: string) { revoked(url); } });
  refreshEmojiImageResources({ revision: ++revision, cacheEpoch: ++epoch, clearedEpoch: epoch });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("local emoji images", () => {
  it("renders cached blobs offline and releases the object URL after the final React consumer", async () => {
    get.mockResolvedValue(record());
    await act(async () => root.render(<><EmojiImage entry={entry} /><EmojiImage entry={entry} /></>));
    expect(host.querySelectorAll("img")).toHaveLength(2);
    expect([...host.querySelectorAll("img")].every((image) => image.src.startsWith("blob:"))).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
    expect(created).toHaveBeenCalledTimes(1);
    await act(async () => root.render(<EmojiImage entry={entry} />));
    expect(revoked).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    expect(revoked).toHaveBeenCalledWith("blob:local-image-1");
  });

  it("shares an object URL between aliases of the same downloaded file", async () => {
    get.mockResolvedValue(record());
    const first = acquireEmojiImage(entry, () => undefined);
    const alias = acquireEmojiImage({ name: "hug-alias", url: entry.url }, () => undefined);
    await settle();
    expect(first.getSnapshot().src).toBe(alias.getSnapshot().src);
    expect(created).toHaveBeenCalledTimes(1);
    first.release();
    expect(revoked).not.toHaveBeenCalled();
    alias.release();
    expect(revoked).toHaveBeenCalledTimes(1);
  });

  it("replaces a visible missing placeholder when background progress announces a file", async () => {
    await act(async () => root.render(<EmojiImage entry={entry} />));
    expect(host.textContent).toBe("未缓存");
    expect(host.querySelector("img")).toBeNull();
    get.mockResolvedValue(record());
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: epoch }));
    expect(host.querySelector("img")?.src).toBe("blob:local-image-1");
    expect(host.querySelector("[data-image-status]")?.getAttribute("data-image-status")).toBe("ready");
  });

  it("recovers from decode errors and URL changes without leaving the image hidden", async () => {
    get.mockResolvedValue(record());
    await act(async () => root.render(<EmojiImage entry={entry} />));
    await act(async () => host.querySelector("img")!.dispatchEvent(new Event("error")));
    expect(host.textContent).toBe("不可用");
    expect(host.querySelector("img")).toBeNull();
    expect(revoked).toHaveBeenCalledWith("blob:local-image-1");
    get.mockResolvedValue(record(entry.url, "2026-10-01T01:00:00.000Z"));
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: epoch }));
    expect(host.querySelector("img")?.src).toBe("blob:local-image-2");
    const next = { ...entry, url: "https://linux.do/new-hugs.png" };
    get.mockResolvedValue(record(next.url));
    await act(async () => root.render(<EmojiImage entry={next} />));
    expect(host.querySelector("img")?.src).toBe("blob:local-image-3");
    expect(host.querySelector("img")?.hidden).toBe(false);
    expect(revoked).toHaveBeenCalledWith("blob:local-image-2");
  });

  it("shows a last good name-bound image until the current URL becomes available", async () => {
    get.mockResolvedValue(record("https://linux.do/old-hugs.png"));
    await act(async () => root.render(<EmojiImage entry={entry} />));
    expect(host.querySelector("img")?.src).toBe("blob:local-image-1");
    get.mockResolvedValue(record());
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: epoch }));
    expect(host.querySelector("img")?.src).toBe("blob:local-image-2");
    expect(revoked).toHaveBeenCalledWith("blob:local-image-1");
  });

  it("invalidates visible URLs on clear and ignores an earlier unfinished local read", async () => {
    let resolve!: (value: EmojiImageRecord) => void;
    get.mockReturnValueOnce(new Promise<EmojiImageRecord>((done) => { resolve = done; })).mockResolvedValue(undefined);
    await act(async () => root.render(<EmojiImage entry={entry} />));
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: ++epoch, clearedEpoch: epoch }));
    await act(async () => resolve(record()));
    expect(created).not.toHaveBeenCalled();
    expect(host.textContent).toBe("未缓存");
    get.mockResolvedValue(record());
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: epoch }));
    expect(host.querySelector("img")).not.toBeNull();
    get.mockResolvedValue(undefined);
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: ++epoch, clearedEpoch: epoch }));
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toBe("未缓存");
    expect(revoked).toHaveBeenCalledTimes(1);
  });

  it("does not allocate a URL if a consumer disappears before IndexedDB responds", async () => {
    let resolve!: (value: EmojiImageRecord) => void;
    get.mockReturnValue(new Promise<EmojiImageRecord>((done) => { resolve = done; }));
    const image = createEmojiImageDom(entry);
    host.append(image.dom);
    await settle();
    image.destroy();
    resolve(record());
    await settle();
    expect(created).not.toHaveBeenCalled();
  });
});
