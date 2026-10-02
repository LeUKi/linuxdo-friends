import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ExpressionDragDrop, ExpressionDragGroup, ExpressionDragHandle, ExpressionGroupDrop, ExpressionSortableItem,
  getExpressionDropTarget, getExpressionKeyboardTarget, isExpressionMoveAllowed,
  type ExpressionDragItem, type ExpressionDragGroupData
} from "./ExpressionDragDrop";

const items: ExpressionDragItem[] = [
  { id: "first", parentId: "root", label: "第一个条件组", isGroup: true },
  { id: "second", parentId: "root", label: "第二个条件组", isGroup: true },
  { id: "a", parentId: "first", label: "帖子", isGroup: false },
  { id: "b", parentId: "first", label: "摘要", isGroup: false },
  { id: "nested", parentId: "first", label: "任意关键词", isGroup: true },
  { id: "c", parentId: "nested", label: "标题", isGroup: false },
  { id: "d", parentId: "second", label: "表情", isGroup: false }
];
const groups: ExpressionDragGroupData[] = [
  { id: "root", label: "任意一种情况", children: ["first", "second"] },
  { id: "first", label: "第一个条件组：全部满足", children: ["a", "b", "nested"] },
  { id: "nested", label: "任意关键词：任意满足", children: ["c"] },
  { id: "second", label: "第二个条件组：全部满足", children: ["d"] }
];
const overlay = () => document.querySelector<HTMLElement>(".expression-drag-overlay");

describe("expression drag targets", () => {
  it("uses destination indices after removing the source and ignores no-op drops", () => {
    expect(getExpressionDropTarget(items, groups, "a", { kind: "item", id: "b", placement: "after" }))
      .toEqual({ groupId: "first", index: 1 });
    expect(getExpressionDropTarget(items, groups, "a", { kind: "item", id: "b", placement: "before" })).toBeNull();
    expect(getExpressionDropTarget(items, groups, "a", { kind: "group", id: "first" }))
      .toEqual({ groupId: "first", index: 2 });
    expect(getExpressionDropTarget(items, groups, "nested", { kind: "group", id: "first" })).toBeNull();
  });

  it("supports cross-group insertion without mutating source lists", () => {
    const before = structuredClone(groups);
    expect(getExpressionDropTarget(items, groups, "a", { kind: "item", id: "d", placement: "before" }))
      .toEqual({ groupId: "second", index: 0 });
    expect(getExpressionDropTarget(items, groups, "nested", { kind: "group", id: "second" }))
      .toEqual({ groupId: "second", index: 1 });
    expect(groups).toEqual(before);
  });

  it("rejects self, descendants, missing targets, and promoting plain conditions to the root", () => {
    expect(isExpressionMoveAllowed(items, groups, "first", "first")).toBe(false);
    expect(isExpressionMoveAllowed(items, groups, "first", "nested")).toBe(false);
    expect(isExpressionMoveAllowed(items, groups, "c", "root")).toBe(false);
    expect(isExpressionMoveAllowed(items, groups, "c", "missing")).toBe(false);
    expect(getExpressionDropTarget(items, groups, "first", { kind: "item", id: "c", placement: "after" })).toBeNull();
    expect(getExpressionDropTarget(items, groups, "a", { kind: "item", id: "a", placement: "after" })).toBeNull();
    expect(isExpressionMoveAllowed(items, groups, "nested", "root")).toBe(true);
  });

  it("can reorder a root branch that is represented by an ordinary condition", () => {
    const rootCondition = { id: "plain", parentId: "root", label: "任一条件", isGroup: false };
    const nextGroups = groups.map((group) => group.id === "root" ? { ...group, children: ["plain", ...group.children] } : group);
    expect(isExpressionMoveAllowed([...items, rootCondition], nextGroups, "plain", "root")).toBe(true);
  });

  it("offers keyboard reorder, explicit nesting, and leaving a group without invalid placements", () => {
    expect(getExpressionKeyboardTarget(items, groups, "a", { groupId: "first", index: 0 }, "ArrowDown"))
      .toEqual({ groupId: "first", index: 1 });
    expect(getExpressionKeyboardTarget(items, groups, "a", { groupId: "first", index: 1 }, "ArrowRight"))
      .toEqual({ groupId: "nested", index: 0 });
    expect(getExpressionKeyboardTarget(items, groups, "a", { groupId: "nested", index: 0 }, "ArrowLeft"))
      .toEqual({ groupId: "first", index: 2 });
    expect(getExpressionKeyboardTarget(items, groups, "first", { groupId: "root", index: 0 }, "ArrowRight"))
      .toEqual({ groupId: "second", index: 0 });
    expect(getExpressionKeyboardTarget(items, groups, "a", { groupId: "first", index: 0 }, "ArrowLeft")).toBeNull();
  });
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  host.setAttribute("data-expression-overlay-root", "");
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const id = this.dataset.expressionItem ?? this.dataset.expressionDropGroup;
    const top = id === "a" ? 20 : id === "b" ? 70 : id === "d" ? 210 : id === "second" ? 260 : 140;
    return { x: 0, y: top, top, left: 0, bottom: top + 40, right: 300, width: 300, height: 40, toJSON: () => ({}) };
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

async function render(readOnly = false) {
  const onMove = vi.fn();
  const simpleItems = items.filter((item) => item.id === "a" || item.id === "b");
  const simpleGroups = [{ id: "first", label: "全部满足", children: ["a", "b"] }];
  await act(async () => root.render(
    <ExpressionDragDrop items={simpleItems} groups={simpleGroups} readOnly={readOnly} onMove={onMove}>
      <ExpressionDragGroup id="first">
        {simpleItems.map((item) => <ExpressionSortableItem key={item.id} id={item.id}>
          <ExpressionDragHandle /><input aria-label={item.label} defaultValue={item.id} />
        </ExpressionSortableItem>)}
        <ExpressionGroupDrop id="first" />
      </ExpressionDragGroup>
    </ExpressionDragDrop>
  ));
  return onMove;
}
async function renderInsideLayer() {
  const onMove = vi.fn();
  const simpleItems = items.filter((item) => item.id === "a" || item.id === "b");
  const simpleGroups = [{ id: "first", label: "全部满足", children: ["a", "b"] }];
  await act(async () => root.render(
    <section data-expression-layer-host="">
      <ExpressionDragDrop items={simpleItems} groups={simpleGroups} onMove={onMove}>
        <ExpressionDragGroup id="first">
          {simpleItems.map((item) => <ExpressionSortableItem key={item.id} id={item.id}>
            <ExpressionDragHandle /><input aria-label={item.label} defaultValue={item.id} />
          </ExpressionSortableItem>)}
          <ExpressionGroupDrop id="first" />
        </ExpressionDragGroup>
      </ExpressionDragDrop>
    </section>
  ));
  return onMove;
}
async function key(target: HTMLElement | Document, code: string, composing = false) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: code === "Space" ? " " : code, code, isComposing: composing }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function pointer(target: HTMLElement | Document, type: string, x: number, y: number) {
  await act(async () => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
    Object.defineProperty(event, "isPrimary", { value: true });
    target.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("ExpressionDragDrop", () => {
  it("uses a dedicated accessible handle; ordinary input keyboard events never start dragging", async () => {
    const onMove = await render();
    expect(host.querySelectorAll("button.expression-drag-handle")).toHaveLength(2);
    expect(host.querySelector("button")?.getAttribute("aria-label")).toBe("拖动帖子");
    await key(host.querySelector("input")!, "Space");
    expect(document.querySelector(".expression-drag-overlay")).toBeNull();
    expect(onMove).not.toHaveBeenCalled();
  });

  it("previews keyboard movement and commits only once on drop", async () => {
    const onMove = await render();
    const handle = host.querySelector<HTMLButtonElement>("button.expression-drag-handle")!;
    handle.focus();
    await key(handle, "Space");
    expect(overlay()?.textContent).toContain("帖子");
    await key(document, "ArrowDown");
    expect(onMove).not.toHaveBeenCalled();
    await key(document, "Enter");
    expect(onMove).toHaveBeenCalledExactlyOnceWith("a", "first", 1);
  });

  it("mounts the drag overlay in the nearest expression layer", async () => {
    const onMove = await renderInsideLayer();
    const layer = host.querySelector("[data-expression-layer-host]")!;
    const handle = host.querySelector<HTMLButtonElement>("button.expression-drag-handle")!;
    handle.focus();
    await key(handle, "Space");
    expect(layer.contains(overlay())).toBe(true);
    expect(onMove).not.toHaveBeenCalled();
    await key(document, "Escape");
  });

  it("requires six pixels of handle movement and commits the pointer insertion once", async () => {
    const onMove = await render();
    const handle = host.querySelector<HTMLButtonElement>("button.expression-drag-handle")!;
    await pointer(handle, "pointerdown", 10, 30);
    await pointer(document, "pointermove", 10, 35);
    expect(overlay()).toBeNull();
    await pointer(document, "pointermove", 10, 38);
    expect(overlay()).not.toBeNull();
    await pointer(document, "pointermove", 10, 100);
    expect(onMove).not.toHaveBeenCalled();
    await pointer(document, "pointerup", 10, 100);
    expect(onMove).toHaveBeenCalledExactlyOnceWith("a", "first", 1);
  });

  it("cancels a pointer drop outside any valid row or group", async () => {
    const onMove = await render();
    const handle = host.querySelector<HTMLButtonElement>("button.expression-drag-handle")!;
    await pointer(handle, "pointerdown", 10, 30);
    await pointer(document, "pointermove", 10, 100);
    await pointer(document, "pointermove", 400, 400);
    await pointer(document, "pointerup", 400, 400);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("shows a named cross-group target and defers reparenting until release", async () => {
    const onMove = vi.fn();
    const activeItems = items.filter((item) => ["a", "b", "d"].includes(item.id));
    const activeGroups = groups.filter((group) => ["first", "second"].includes(group.id))
      .map((group) => ({ ...group, children: group.children.filter((id) => id !== "nested") }));
    await act(async () => root.render(<ExpressionDragDrop items={activeItems} groups={activeGroups} onMove={onMove}>
      {activeGroups.map((group) => <ExpressionDragGroup key={group.id} id={group.id}>
        {group.children.map((id) => <ExpressionSortableItem key={id} id={id}><ExpressionDragHandle /></ExpressionSortableItem>)}
        <ExpressionGroupDrop id={group.id} />
      </ExpressionDragGroup>)}
    </ExpressionDragDrop>));
    const handle = host.querySelector<HTMLButtonElement>('[aria-label="拖动帖子"]')!;
    await pointer(handle, "pointerdown", 10, 30);
    await pointer(document, "pointermove", 10, 50);
    await pointer(document, "pointermove", 10, 240);
    expect(host.querySelector('[data-expression-group="second"][data-drop-target]')?.textContent).toContain("移入此组 · 第二个条件组：全部满足");
    expect(onMove).not.toHaveBeenCalled();
    await pointer(document, "pointerup", 10, 240);
    expect(onMove).toHaveBeenCalledExactlyOnceWith("a", "second", 1);
  });

  it("consumes drag Escape before the parent modal and leaves data unchanged", async () => {
    const onMove = await render();
    const parentEscape = vi.fn();
    window.addEventListener("keydown", parentEscape);
    try {
      const handle = host.querySelector<HTMLButtonElement>("button.expression-drag-handle")!;
      handle.focus();
      await key(handle, "Space");
      parentEscape.mockClear();
      await key(document, "Escape");
      expect(parentEscape).not.toHaveBeenCalled();
      expect(onMove).not.toHaveBeenCalled();
      expect(overlay()).toBeNull();
    } finally { window.removeEventListener("keydown", parentEscape); }
  });

  it("ignores IME activation and completion keys", async () => {
    const onMove = await render();
    const handle = host.querySelector<HTMLButtonElement>("button.expression-drag-handle")!;
    handle.focus();
    await key(handle, "Space", true);
    expect(overlay()).toBeNull();
    await key(handle, "Space");
    await key(document, "Enter", true);
    expect(onMove).not.toHaveBeenCalled();
    expect(overlay()).not.toBeNull();
    await key(document, "Escape");
  });

  it("disables handles and drop targets while read only", async () => {
    const onMove = await render(true);
    const handle = host.querySelector<HTMLButtonElement>("button.expression-drag-handle")!;
    expect(handle.disabled).toBe(true);
    await key(handle, "Space");
    expect(onMove).not.toHaveBeenCalled();
    expect(overlay()).toBeNull();
  });
});
