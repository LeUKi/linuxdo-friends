import React, { act, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmojiPickerPanel, type EmojiPickerHandle } from "./EmojiPickerPanel";
import { buildEmojiPickerLayout, emojiPickerVisibleRows, moveEmojiPicker } from "./emojiPickerLayout";
const { priority } = vi.hoisted(() => ({ priority: vi.fn() }));
vi.mock("./emojiImageResources", () => ({ prioritizeEmojiImages: priority }));
vi.mock("./EmojiImage", () => ({
  EmojiImage: ({ entry }: { entry: { name: string } }) => <img alt={entry.name} src={`blob:${entry.name}`} />,
  useEmojiImage: (entry: { name: string }) => ({ snapshot: { status: "ready", origin: "cache", stale: entry.name === "old", updateStatus: entry.name === "old" ? "downloading" : undefined } })
}));
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); priority.mockClear();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const entries = [{ name: "heart", group: "情绪" }, { name: "hugs", group: "情绪" }, { name: "old", group: "自定义" }, { name: "new", group: "自定义" }];
async function search(value: string) {
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>('[aria-label="搜索表情名称或分组"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
describe("shared grouped emoji picker", () => {
  it("shows all groups, keeps search independent of selection, and previews names at the side", async () => {
    const select = vi.fn();
    function Harness() { const [query, setQuery] = useState(""); return <EmojiPickerPanel entries={entries} value="heart" query={query} onQueryChange={setQuery} onSelect={select} />; }
    await act(async () => root.render(<Harness />));
    expect(host.querySelectorAll('[role="rowheader"]')).toHaveLength(2);
    expect(host.querySelectorAll('[role="gridcell"]')).toHaveLength(4);
    expect(host.querySelector<HTMLInputElement>("input")?.value).toBe("");
    expect([...host.querySelectorAll('[role="gridcell"]')].every((cell) => cell.textContent === "")).toBe(true);
    await act(async () => host.querySelector<HTMLElement>('[aria-label="old"]')!.dispatchEvent(new Event("pointerover", { bubbles: true })));
    expect(host.querySelector(".emoji-picker-preview")?.textContent).toContain("old");
    expect(host.querySelector(".emoji-picker-preview")?.textContent).toContain("旧版图片");
    expect(host.querySelector(".emoji-picker-preview")?.textContent).toContain("正在更新");
    await search("自定义");
    expect(host.querySelectorAll('[role="gridcell"]')).toHaveLength(2);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="new"]')!.click());
    expect(select).toHaveBeenCalledWith("new");
    expect(host.querySelector(".emoji-picker-panel")).not.toBeNull();
    expect(host.querySelector<HTMLInputElement>("input")?.value).toBe("自定义");
  });

  it("exposes unknown names without narrowing or closing the visible catalog", async () => {
    await act(async () => root.render(<EmojiPickerPanel entries={entries} value="not-yet-in-catalog" query="" onSelect={() => undefined} />));
    expect(host.querySelectorAll('[role="gridcell"]')).toHaveLength(4);
    expect(host.querySelector(".emoji-picker-preview")?.textContent).toContain("not-yet-in-catalog");
  });

  it("keeps 2366 results reachable with bounded DOM and prioritizes the visible window", async () => {
    const large = Array.from({ length: 2366 }, (_, index) => ({ name: `emoji_${index}`, group: `group_${Math.floor(index / 100)}`, url: `https://linux.do/${index}.png` }));
    const ref = createRef<EmojiPickerHandle>();
    await act(async () => root.render(<EmojiPickerPanel ref={ref} entries={large} value="" query="" onSelect={() => undefined} />));
    expect(host.textContent).toContain("2366 个结果");
    expect(host.querySelectorAll('[role="gridcell"]').length).toBeLessThan(160);
    expect(priority.mock.calls.at(-1)?.[0].length).toBeLessThan(160);
    await act(async () => { ref.current!.move("last"); });
    expect(host.querySelector('[role="gridcell"][aria-label="emoji_2365"]')).not.toBeNull();
    expect(host.querySelector('[role="gridcell"][aria-label="emoji_0"]')).toBeNull();
    expect(host.querySelectorAll('[role="gridcell"]').length).toBeLessThan(160);
    expect(priority.mock.calls.at(-1)?.[0][0].name).toBe("emoji_2365");
  });

  it("supports keyboard selection but does not accept an IME confirmation or a read-only click", async () => {
    const select = vi.fn();
    await act(async () => root.render(<EmojiPickerPanel entries={entries} value="heart" query="" onSelect={select} />));
    const grid = host.querySelector('[role="grid"]')!;
    await act(async () => grid.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
    await act(async () => grid.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })));
    expect(select).not.toHaveBeenCalled();
    await act(async () => grid.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(select).toHaveBeenCalledWith("hugs");
    select.mockClear();
    await act(async () => root.render(<EmojiPickerPanel entries={entries} value="heart" query="" onSelect={select} readOnly />));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="hugs"]')!.click());
    expect(select).not.toHaveBeenCalled();
  });
});

describe("grouped virtual row layout", () => {
  it("navigates across short rows and group boundaries without skipping or losing cells", () => {
    const layout = buildEmojiPickerLayout(Array.from({ length: 11 }, (_, index) => ({ name: String(index), group: index < 8 ? "a" : "b" })), "", 5);
    expect(moveEmojiPicker(layout, "4", "down", 320)).toBe("7");
    expect(moveEmojiPicker(layout, "7", "down", 320)).toBe("10");
    expect(moveEmojiPicker(layout, "10", "home", 320)).toBe("8");
    expect(moveEmojiPicker(layout, "8", "left", 320)).toBe("7");
    expect(emojiPickerVisibleRows(layout, layout.height - 1, 100).some((row) => row.type === "images" && row.entries.some((entry) => entry.name === "10"))).toBe(true);
  });
  it("retains every matching group and deduplicates names without a candidate limit", () => {
    const layout = buildEmojiPickerLayout([...entries, entries[0]], "", 2);
    expect(layout.entries).toHaveLength(4);
    expect(layout.rows.filter((row) => row.type === "group")).toHaveLength(2);
    expect(buildEmojiPickerLayout(entries, "自定义", 2).entries.map((entry) => entry.name)).toEqual(["old", "new"]);
  });
});
