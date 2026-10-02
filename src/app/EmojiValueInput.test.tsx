import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { EmojiValueInput } from "./EmojiValueInput";
import { refreshEmojiImageResources } from "./emojiImageResources";
import type { EmojiImageRecord } from "../domain/emojiImages";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../storage/emojiImageStorage", () => ({ emojiImageStore: { get } }));
vi.mock("../domain/bundledEmoji", () => ({ getBundledEmojiByName: () => undefined, getBundledEmojiByUrl: () => undefined, bundledEmojiEntries: [] }));

let root: Root;
let host: HTMLDivElement;
let created: Mock<() => string>;
let revoked: Mock<(url: string) => void>;
let revision = 300;
let cacheEpoch = 300;
const entries = [
  { name: "heart", group: "情绪", url: "https://linux.do/heart.png" },
  { name: "hugs", group: "自定义", url: "https://linux.do/hugs.png" }
];
const onChange = vi.fn();
const onBlur = vi.fn();

function Harness({ readOnly = false, dialog = false }: { readOnly?: boolean; dialog?: boolean }) {
  const [value, setValue] = useState("heart");
  const control = <EmojiValueInput entries={entries} label="回应表情" value={value} readOnly={readOnly} onBlur={onBlur} onChange={(next) => { onChange(next); setValue(next); }} />;
  return <>{dialog ? <section role="dialog" data-expression-layer-host=""><div className="clipped-test-container">{control}</div></section> : control}<button type="button" id="outside-control">外部控件</button></>;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  get.mockReset().mockResolvedValue(undefined); onChange.mockReset(); onBlur.mockReset();
  let serial = 0;
  created = vi.fn(() => `blob:emoji-value-${++serial}`); revoked = vi.fn();
  vi.stubGlobal("URL", class extends URL { static createObjectURL() { return created(); } static revokeObjectURL(url: string) { revoked(url); } });
  cacheEpoch = ++revision;
  refreshEmojiImageResources({ revision, cacheEpoch, clearedEpoch: cacheEpoch });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const valueInput = () => host.querySelector<HTMLInputElement>('[aria-label="回应表情"]')!;
const toggle = () => host.querySelector<HTMLButtonElement>('[aria-label="选择回应表情"]')!;
const popup = () => document.querySelector<HTMLElement>('[data-expression-layer="emoji"]');
const search = () => popup()!.querySelector<HTMLInputElement>('[aria-label="搜索表情名称或分组"]')!;
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function key(target: HTMLElement, key: string, isComposing = false) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing });
  await act(async () => target.dispatchEvent(event));
  return event;
}

describe("floating emoji value input", () => {
  it("keeps the value compact and opens an unfiltered popup without moving input focus", async () => {
    await act(async () => root.render(<Harness dialog />));
    expect(popup()).toBeNull();
    await act(async () => { valueInput().focus(); valueInput().click(); });
    expect(document.activeElement).toBe(valueInput());
    expect(search().value).toBe("");
    expect(popup()!.querySelectorAll('[role="gridcell"]')).toHaveLength(2);
    expect(host.querySelector('[role="dialog"]')?.contains(popup())).toBe(true);
    expect(host.querySelector('.clipped-test-container')?.contains(popup())).toBe(false);
    await type(valueInput(), "future-emoji");
    expect(onChange).toHaveBeenLastCalledWith("future-emoji");
    expect(search().value).toBe("");
  });

  it("focuses search from the button, keeps search separate and restores focus after choosing", async () => {
    await act(async () => root.render(<Harness />));
    await act(async () => toggle().click());
    expect(document.activeElement).toBe(search());
    await type(search(), "hugs");
    expect(valueInput().value).toBe("heart");
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => popup()!.querySelector<HTMLButtonElement>('[role="gridcell"][aria-label="hugs"]')!.click());
    expect(onChange).toHaveBeenCalledWith("hugs");
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(valueInput());
    await act(async () => toggle().click());
    expect(search().value).toBe("");
  });

  it("leaves external focus alone on outside click or Tab departure", async () => {
    await act(async () => root.render(<Harness />));
    await act(async () => toggle().click());
    const outside = host.querySelector<HTMLButtonElement>("#outside-control")!;
    await act(async () => { outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); outside.focus(); });
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(outside);
    await act(async () => toggle().click());
    await key(search(), "Tab");
    await act(async () => outside.focus());
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(outside);
    expect(onBlur).toHaveBeenCalled();
  });

  it("closes only the popup on Escape and leaves IME confirmation and Escape to the input", async () => {
    const outerEscape = vi.fn();
    window.addEventListener("keydown", outerEscape);
    try {
      await act(async () => root.render(<Harness />));
      await act(async () => toggle().click());
      await key(search(), "Enter", true);
      expect(onChange).not.toHaveBeenCalled();
      await key(search(), "Escape", true);
      expect(popup()).not.toBeNull();
      outerEscape.mockClear();
      const escape = await key(search(), "Escape");
      expect(escape.defaultPrevented).toBe(true);
      expect(outerEscape).not.toHaveBeenCalled();
      expect(popup()).toBeNull();
      expect(document.activeElement).toBe(valueInput());
    } finally { window.removeEventListener("keydown", outerEscape); }
  });

  it("supports entry into grid navigation from the value and search inputs", async () => {
    await act(async () => root.render(<Harness />));
    await act(async () => valueInput().focus());
    await key(valueInput(), "ArrowDown");
    const grid = popup()!.querySelector<HTMLElement>('[role="grid"]')!;
    expect(document.activeElement).toBe(grid);
    await key(grid, "ArrowRight");
    await key(grid, "Enter");
    expect(valueInput().value).toBe("hugs");
    expect(popup()).toBeNull();
  });

  it("tabs out of the portaled grid to the next control after the value instead of the end of the dialog", async () => {
    await act(async () => root.render(<section role="dialog" data-expression-layer-host=""><EmojiValueInput entries={entries} label="回应表情" value="heart" onChange={onChange} /><button type="button" id="next-condition">下一条件</button><button type="button" id="dialog-footer">保存</button></section>));
    await act(async () => toggle().click());
    const grid = popup()!.querySelector<HTMLElement>('[role="grid"]')!;
    await act(async () => grid.focus());
    const tab = await key(grid, "Tab");
    expect(tab.defaultPrevented).toBe(true);
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("#next-condition"));
  });

  it("returns Shift+Tab from popup search to the value while preserving Tab within the popup", async () => {
    await act(async () => root.render(<Harness dialog />));
    await act(async () => toggle().click());
    const forward = await key(search(), "Tab");
    expect(forward.defaultPrevented).toBe(false);
    expect(popup()).not.toBeNull();
    const backwards = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => search().dispatchEvent(backwards));
    expect(backwards.defaultPrevented).toBe(true);
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(valueInput());
  });

  it("does not edit or open a picker while read only and closes a previously open picker", async () => {
    await act(async () => root.render(<Harness />));
    await act(async () => toggle().click());
    await act(async () => root.render(<Harness readOnly />));
    expect(popup()).toBeNull();
    expect(valueInput().readOnly).toBe(true);
    expect(toggle().disabled).toBe(true);
    await act(async () => valueInput().click());
    expect(popup()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shares offline Blob resources with the grid and releases popup-only images on close", async () => {
    get.mockImplementation(async (url: string) => ({ url, names: entries.filter((entry) => entry.url === url).map((entry) => entry.name), cachedAt: "2026-10-01T00:00:00.000Z", blob: new Blob(["image"], { type: "image/png" }), contentType: "image/png", byteLength: 5 } satisfies EmojiImageRecord));
    await act(async () => root.render(<Harness />));
    const current = host.querySelector<HTMLImageElement>("img")!.src;
    await act(async () => toggle().click());
    expect(popup()!.querySelector<HTMLImageElement>('[aria-label="heart"] img')!.src).toBe(current);
    expect(created).toHaveBeenCalledTimes(2);
    await key(search(), "Escape");
    expect(revoked).toHaveBeenCalledTimes(1);
    expect(revoked).not.toHaveBeenCalledWith(current);
    await act(async () => root.render(null));
    expect(revoked).toHaveBeenCalledWith(current);
  });

  it("updates a visible missing image without closing or resetting search and focus", async () => {
    await act(async () => root.render(<Harness />));
    await act(async () => toggle().click());
    await type(search(), "hugs");
    expect(popup()!.querySelector('[role="gridcell"][aria-label="hugs"] img')).toBeNull();
    get.mockResolvedValue({ url: entries[1].url, names: ["hugs"], cachedAt: "2026-10-01T00:00:00.000Z", blob: new Blob(["image"], { type: "image/png" }), contentType: "image/png", byteLength: 5 } satisfies EmojiImageRecord);
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch }));
    expect(search().value).toBe("hugs");
    expect(document.activeElement).toBe(search());
    expect(popup()!.querySelector<HTMLImageElement>('[role="gridcell"][aria-label="hugs"] img')!.src).toMatch(/^blob:/);
    expect(onChange).not.toHaveBeenCalled();
  });
});
