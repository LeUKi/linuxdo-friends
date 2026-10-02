import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { startCompletion } from "@codemirror/autocomplete";
import { undo } from "@codemirror/commands";
import { DredgeExpressionCodeEditor } from "./DredgeExpressionCodeEditor";
import { emojiStringContext, emojiStringReplacement } from "./emojiExpressionContext";
import { parseDredgeExpression } from "../domain/dredgeExpression";
import { refreshEmojiImageResources } from "./emojiImageResources";
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../storage/emojiImageStorage", () => ({ emojiImageStore: { get } }));
const originalRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
const originalRect = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
let root: Root;
let host: HTMLDivElement;
let revoke = vi.fn();
let create = vi.fn(() => "blob:qa-picker-image");
let revision = 3000;
let epoch = 3000;
const entries = [{ name: "qa_hugs", group: "custom", url: "https://linux.do/qa-hugs.png" }, { name: "qa_heart", group: "custom", url: "https://linux.do/qa-heart.png" }];
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [new DOMRect(0, 0, 1, 20)] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 0, 1, 20) });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  get.mockReset().mockResolvedValue(undefined); revoke = vi.fn(); create = vi.fn(() => "blob:qa-picker-image");
  vi.stubGlobal("URL", class extends URL { static createObjectURL(): string { return create(); } static revokeObjectURL(url: string) { revoke(url); } });
  refreshEmojiImageResources({ revision: ++revision, cacheEpoch: ++epoch });
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  if (originalRects) Object.defineProperty(Range.prototype, "getClientRects", originalRects); else delete (Range.prototype as unknown as Record<string, unknown>).getClientRects;
  if (originalRect) Object.defineProperty(Range.prototype, "getBoundingClientRect", originalRect); else delete (Range.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
});
async function render(source: string, options: { entries?: typeof entries; readOnly?: boolean; layer?: boolean } = {}) {
  function Harness() { const [value, setValue] = useState(source); return <DredgeExpressionCodeEditor value={value} onChange={setValue} emojiEntries={options.entries ?? entries} readOnly={options.readOnly} />; }
  await act(async () => root.render(options.layer ? <section data-expression-layer-host=""><Harness /></section> : <Harness />));
  return EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
}
async function position(view: EditorView, offset: number) {
  await act(async () => { view.dispatch({ selection: { anchor: offset } }); await new Promise((resolve) => setTimeout(resolve, 30)); });
}
async function key(view: EditorView, value: string, extra: KeyboardEventInit = {}) {
  await act(async () => { view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra })); });
}
function record(url = entries[0].url, time = "2026-10-01T00:00:00Z") { return { url, blob: new Blob(["image"]), contentType: "image/png", cachedAt: time, byteLength: 5, names: ["qa_hugs"] }; }
const emojiTooltip = () => document.querySelector<HTMLElement>(".dredge-emoji-tooltip");
const completionTooltip = () => document.querySelector<HTMLElement>(".cm-tooltip-autocomplete");

describe("emoji string context", () => {
  it("finds real comparison operands, including reversed operands and partial JSON escapes", () => {
    const text = 'emoji() === "qa_hugs" && true';
    expect(emojiStringContext(text, text.indexOf("qa_hugs") + 3)).toMatchObject({ from: text.indexOf('"'), to: text.indexOf('"', text.indexOf('"') + 1) + 1, query: "qa_", value: "qa_hugs" });
    const reversed = '"qa_hugs" !== emoji()';
    expect(emojiStringContext(reversed, 4)?.query).toBe("qa_");
    const partial = 'emoji() == "a\\u';
    expect(emojiStringContext(partial, partial.length)?.query).toBe("a");
    expect(emojiStringContext('contain(text(), "emoji() == \\"x")', 24)).toBeNull();
    expect(emojiStringContext('emoji(1) == "x', 14)).toBeNull();
    expect(emojiStringContext('emoji() ==\n"x', 13)).toBeNull();
  });
  it("replaces the entire literal with JSON escaping, retaining suffix expression text", () => {
    const source = 'emoji() == "qa_middle_suffix" && true';
    const context = emojiStringContext(source, source.indexOf("middle") + 2)!;
    const replacement = emojiStringReplacement(context, 'odd"\\name');
    const result = source.slice(0, replacement.from) + replacement.insert + source.slice(replacement.to);
    expect(result).toBe(`emoji() == ${JSON.stringify('odd"\\name')} && true`);
    expect(parseDredgeExpression(result).ok).toBe(true);
  });
});

describe("CodeMirror shared emoji grid", () => {
  it("uses the shared grid at the cursor and commits a middle-of-string replacement as one undo step", async () => {
    const source = 'emoji() == "qa_wrong_suffix" && true';
    const view = await render(source);
    await position(view, source.indexOf("qa_wrong") + 3);
    expect(emojiTooltip()?.querySelector(".emoji-picker-panel")).not.toBeNull();
    expect(host.querySelector(".cm-editor")?.contains(emojiTooltip())).toBe(false);
    expect(completionTooltip()).toBeNull();
    expect(view.contentDOM.getAttribute("aria-controls")).toBe(document.querySelector('[role="grid"]')?.id);
    expect(view.contentDOM.getAttribute("aria-activedescendant")).toBeTruthy();
    await act(async () => document.querySelector<HTMLButtonElement>('[role="gridcell"][aria-label="qa_hugs"]')!.click());
    expect(view.state.doc.toString()).toBe('emoji() == "qa_hugs" && true');
    expect(emojiTooltip()).toBeNull();
    await act(async () => { undo(view); });
    expect(view.state.doc.toString()).toBe(source);
  });

  it("mounts CodeMirror tooltips in the nearest expression layer when available", async () => {
    const source = 'emoji() == "qa_hugs"';
    const view = await render(source, { layer: true });
    await position(view, source.indexOf("qa_hugs") + 3);
    const layer = host.querySelector("[data-expression-layer-host]")!;
    expect(layer.contains(emojiTooltip())).toBe(true);
    expect(host.querySelector(".cm-editor")?.contains(emojiTooltip())).toBe(false);
  });

  it("keeps the portaled picker alive when focus enters it, then commits the selection", async () => {
    const source = 'emoji() == "qa_"';
    const view = await render(source);
    await position(view, source.length - 1);
    const cell = emojiTooltip()!.querySelector<HTMLButtonElement>('[aria-label="qa_hugs"]')!;
    await act(async () => { view.focus(); cell.focus(); });
    expect(cell.isConnected).toBe(true);
    expect(emojiTooltip()).not.toBeNull();
    await act(async () => cell.click());
    expect(view.state.doc.toString()).toBe('emoji() == "qa_hugs"');
    expect(view.hasFocus).toBe(true);
  });

  it("leaves ordinary function and kind completion on the CodeMirror completion engine", async () => {
    const view = await render("cont");
    await position(view, 4);
    await act(async () => { startCompletion(view); await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(completionTooltip()?.textContent).toContain("contain()");
    expect(emojiTooltip()).toBeNull();
    await act(async () => view.dispatch({ changes: { from: 0, to: 4, insert: 'kind() == "' }, selection: { anchor: 11 } }));
    await act(async () => { startCompletion(view); await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(completionTooltip()?.textContent).toContain("reply");
    expect(emojiTooltip()).toBeNull();
  });

  it("does not select on IME confirmation and supports explicit navigation plus Escape", async () => {
    const source = 'emoji() == "qa_"';
    const view = await render(source);
    await position(view, source.length - 1);
    await key(view, " ", { ctrlKey: true, code: "Space" });
    await act(async () => view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
    await key(view, "Enter", { isComposing: true, keyCode: 229 });
    expect(view.state.doc.toString()).toBe(source);
    await act(async () => view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
    expect(view.compositionStarted).toBe(false);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 110)); });
    await key(view, "Escape");
    expect(emojiTooltip()).toBeNull();
    await key(view, " ", { ctrlKey: true, code: "Space" });
    await key(view, "ArrowRight");
    await key(view, "Enter");
    expect(view.state.doc.toString()).toBe('emoji() == "qa_heart"');
  });

  it("updates images without closing the grid and releases local URLs on Escape", async () => {
    const source = 'emoji() == "qa_h';
    const view = await render(source);
    await position(view, source.length);
    const grid = document.querySelector(".emoji-picker-viewport");
    expect(grid).not.toBeNull();
    get.mockImplementation(async (entry: { url?: string }) => record(entry.url));
    await act(async () => refreshEmojiImageResources({ revision: ++revision, cacheEpoch: epoch }));
    expect(document.querySelector(".emoji-picker-viewport")).toBe(grid);
    expect(document.querySelector<HTMLImageElement>(".emoji-picker-row img")?.src).toBe("blob:qa-picker-image");
    await key(view, "Escape");
    expect(revoke).toHaveBeenCalled();
  });

  it("virtualizes all 2366 candidates and can reach the last group from the keyboard", async () => {
    const large = Array.from({ length: 2366 }, (_, index) => ({ name: `qa_${index}`, group: `group_${Math.floor(index / 100)}`, url: `https://linux.do/${index}.png` }));
    const source = 'emoji() == "';
    const view = await render(source, { entries: large });
    await position(view, source.length);
    expect(emojiTooltip()?.textContent).toContain("2366 个结果");
    expect(document.querySelectorAll('[role="gridcell"]').length).toBeLessThan(160);
    await key(view, " ", { ctrlKey: true, code: "Space" });
    await key(view, "End", { ctrlKey: true });
    expect(document.querySelector('[role="gridcell"][aria-label="qa_2365"]')).not.toBeNull();
    await key(view, "Enter");
    expect(view.state.doc.toString()).toBe('emoji() == "qa_2365"');
  });

  it("releases the shared picker images when the editor unmounts", async () => {
    get.mockResolvedValue(record());
    const source = 'emoji() == "qa_hugs';
    const view = await render(source, { entries: [entries[0]] });
    await position(view, source.length);
    expect(document.querySelector(".emoji-picker-panel img")).not.toBeNull();
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => root.render(null));
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it("does not open the emoji picker in a read-only editor", async () => {
    const source = 'emoji() == "qa_h';
    const view = await render(source, { readOnly: true });
    await position(view, source.length);
    await key(view, " ", { ctrlKey: true, code: "Space" });
    expect(emojiTooltip()).toBeNull();
    expect(view.state.doc.toString()).toBe(source);
  });
});
