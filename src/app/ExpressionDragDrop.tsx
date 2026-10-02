import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DndContext, DragOverlay, KeyboardSensor, MeasuringStrategy, PointerSensor, pointerWithin,
  useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DragMoveEvent, type KeyboardCoordinateGetter
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useOverlayTarget } from "./FloatingLayer";
import "../styles/parts/12-expression-drag.css";

export interface ExpressionDragItem { id: string; parentId: string; label: string; isGroup: boolean }
export interface ExpressionDragGroupData { id: string; label: string; children: string[] }
export interface ExpressionMoveTarget { groupId: string; index: number }
export type ExpressionOverTarget = { kind: "item"; id: string; placement: "before" | "after" } | { kind: "group"; id: string };

/** The root represents code lines; a nested ordinary condition cannot become a line by dragging. */
export function isExpressionMoveAllowed(items: ExpressionDragItem[], groups: ExpressionDragGroupData[], id: string, groupId: string): boolean {
  const item = items.find((entry) => entry.id === id);
  if (!item || !groups.some((group) => group.id === groupId)) return false;
  if (groupId === "root" && item.parentId !== "root" && !item.isGroup) return false;
  const seen = new Set<string>();
  let ancestor: string | undefined = groupId;
  while (ancestor && ancestor !== "root") {
    if (ancestor === id || seen.has(ancestor)) return false;
    seen.add(ancestor);
    ancestor = items.find((entry) => entry.id === ancestor)?.parentId;
  }
  return true;
}

function remainingChildren(groups: ExpressionDragGroupData[], groupId: string, activeId: string): string[] {
  return groups.find((group) => group.id === groupId)?.children.filter((id) => id !== activeId) ?? [];
}

function originTarget(items: ExpressionDragItem[], groups: ExpressionDragGroupData[], activeId: string): ExpressionMoveTarget | null {
  const item = items.find((entry) => entry.id === activeId);
  const index = item ? groups.find((group) => group.id === item.parentId)?.children.indexOf(activeId) : undefined;
  return item && index !== undefined && index >= 0 ? { groupId: item.parentId, index } : null;
}

function sameTarget(a: ExpressionMoveTarget | null, b: ExpressionMoveTarget | null): boolean {
  return a?.groupId === b?.groupId && a?.index === b?.index;
}

/** Index is measured in the destination after removing the dragged item. No-op drops return null. */
export function getExpressionDropTarget(items: ExpressionDragItem[], groups: ExpressionDragGroupData[], activeId: string, over: ExpressionOverTarget): ExpressionMoveTarget | null {
  if (over.kind === "item" && over.id === activeId) return null;
  const overItem = over.kind === "item" ? items.find((item) => item.id === over.id) : undefined;
  const groupId = over.kind === "group" ? over.id : overItem?.parentId;
  if (!groupId || !isExpressionMoveAllowed(items, groups, activeId, groupId)) return null;
  const children = remainingChildren(groups, groupId, activeId);
  const overIndex = over.kind === "item" ? children.indexOf(over.id) : children.length;
  if (overIndex < 0) return null;
  const target = { groupId, index: overIndex + (over.kind === "item" && over.placement === "after" ? 1 : 0) };
  return sameTarget(originTarget(items, groups, activeId), target) ? null : target;
}

/** Arrow keys change an insertion position; nesting and leaving a group are explicit right/left actions. */
export function getExpressionKeyboardTarget(items: ExpressionDragItem[], groups: ExpressionDragGroupData[], activeId: string, current: ExpressionMoveTarget, key: string): ExpressionMoveTarget | null {
  const children = remainingChildren(groups, current.groupId, activeId);
  let next: ExpressionMoveTarget | null = null;
  if (key === "ArrowUp" && current.index > 0) next = { ...current, index: current.index - 1 };
  if (key === "ArrowDown" && current.index < children.length) next = { ...current, index: current.index + 1 };
  if (key === "ArrowRight") {
    const child = items.find((item) => item.id === children[current.index]);
    if (child?.isGroup) next = { groupId: child.id, index: 0 };
  }
  if (key === "ArrowLeft") {
    const group = items.find((item) => item.id === current.groupId);
    if (group) {
      const siblings = remainingChildren(groups, group.parentId, activeId);
      const index = siblings.indexOf(group.id);
      if (index >= 0) next = { groupId: group.parentId, index: index + 1 };
    }
  }
  return next && isExpressionMoveAllowed(items, groups, activeId, next.groupId) ? next : null;
}

const groupDropId = (id: string) => `expression-group-drop:${id}`;
type DragData = { kind: "item" | "group"; id: string };

class ExpressionKeyboardSensor extends KeyboardSensor {
  static activators = KeyboardSensor.activators.map((activator) => ({
    ...activator,
    handler: (...args: Parameters<typeof activator.handler>) => {
      const event = args[0].nativeEvent;
      if (event.isComposing || event.keyCode === 229) return false;
      return activator.handler(...args);
    }
  }));
}

interface DragContextValue {
  items: ExpressionDragItem[];
  groups: ExpressionDragGroupData[];
  activeId: string | null;
  preview: ExpressionMoveTarget | null;
  readOnly: boolean;
}
const DragContext = createContext<DragContextValue | null>(null);
function useExpressionDrag() {
  const context = useContext(DragContext);
  if (!context) throw new Error("Expression drag components must be inside ExpressionDragDrop.");
  return context;
}

export function ExpressionDragDrop({ items, groups, readOnly = false, onMove, children }: {
  items: ExpressionDragItem[];
  groups: ExpressionDragGroupData[];
  readOnly?: boolean;
  onMove: (id: string, targetGroupId: string, index: number) => void;
  children: ReactNode;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ExpressionMoveTarget | null>(null);
  const [overlayRoot, setOverlayRoot] = useState<Element | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [rootElement, setRootElement] = useState<HTMLDivElement | null>(null);
  const overlayTarget = useOverlayTarget(rootElement);
  const keyboardTarget = useRef<ExpressionMoveTarget | null>(null);
  const pointerPosition = useRef<{ x: number; y: number } | null>(null);
  const previewRef = useRef<ExpressionMoveTarget | null>(null);
  const lastDropAnnouncement = useRef("位置未改变。");
  const dragStructure = useRef<string | null>(null);
  const structureKey = JSON.stringify(groups.map(({ id, children }) => [id, children]));
  const activeItem = items.find((item) => item.id === activeId);

  const updatePreview = useCallback((target: ExpressionMoveTarget | null) => {
    previewRef.current = target;
    setPreview((previous) => sameTarget(previous, target) ? previous : target);
  }, []);
  const targetDropId = useCallback((target: ExpressionMoveTarget, id: string) => {
    return remainingChildren(groups, target.groupId, id)[target.index] ?? groupDropId(target.groupId);
  }, [groups]);

  const coordinateGetter: KeyboardCoordinateGetter = useCallback((event, { active, currentCoordinates, context }) => {
    if (event.isComposing || !event.code.startsWith("Arrow")) return;
    event.preventDefault();
    const id = String(active);
    const current = keyboardTarget.current ?? originTarget(items, groups, id);
    if (!current) return;
    const target = getExpressionKeyboardTarget(items, groups, id, current, event.code);
    if (!target) return;
    const dropId = targetDropId(target, id);
    const container = context.droppableContainers.get(dropId);
    const rect = context.droppableRects.get(dropId);
    if (!container || !rect) return;
    keyboardTarget.current = target;
    updatePreview(sameTarget(target, originTarget(items, groups, id)) ? null : target);
    container.node.current?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
    return { x: currentCoordinates.x + rect.left - (context.collisionRect?.left ?? 0), y: currentCoordinates.y + rect.top - (context.collisionRect?.top ?? 0) };
  }, [items, groups, targetDropId, updatePreview]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(ExpressionKeyboardSensor, { coordinateGetter, scrollBehavior: "auto", keyboardCodes: { start: ["Space", "Enter"], cancel: ["Escape"], end: ["Space", "Enter", "Tab"] } })
  );

  const collisionDetection: CollisionDetection = useCallback((args) => {
    if (keyboardTarget.current) return [{ id: targetDropId(keyboardTarget.current, String(args.active.id)) }];
    pointerPosition.current = args.pointerCoordinates;
    // The smallest hit rect is the deepest visible condition/group. Do not snap an outside drop back into the editor.
    return pointerWithin(args).filter((collision) => {
      const data = args.droppableContainers.find((container) => container.id === collision.id)?.data.current as DragData | undefined;
      if (!data) return false;
      const groupId = data.kind === "group" ? data.id : items.find((item) => item.id === data.id)?.parentId;
      return data.id !== args.active.id && !!groupId && isExpressionMoveAllowed(items, groups, String(args.active.id), groupId);
    }).sort((a, b) => {
      const aRect = args.droppableRects.get(a.id);
      const bRect = args.droppableRects.get(b.id);
      return (aRect ? aRect.width * aRect.height : Infinity) - (bRect ? bRect.width * bRect.height : Infinity);
    }).slice(0, 1);
  }, [items, groups, targetDropId]);

  useEffect(() => {
    if (!activeId) return;
    const document = rootRef.current?.ownerDocument;
    if (!document) return;
    function consumeEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      // dnd-kit's sensor also listens on this document; stop the parent modal, not that same-node listener.
      event.stopPropagation();
    }
    function guardComposition(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229) event.stopImmediatePropagation();
    }
    document.addEventListener("keydown", consumeEscape);
    document.addEventListener("keydown", guardComposition, true);
    return () => {
      document.removeEventListener("keydown", consumeEscape);
      document.removeEventListener("keydown", guardComposition, true);
    };
  }, [activeId]);

  function reset() {
    setActiveId(null);
    updatePreview(null);
    keyboardTarget.current = null;
    pointerPosition.current = null;
    dragStructure.current = null;
  }
  function move(event: DragMoveEvent) {
    if (readOnly) { updatePreview(null); return; }
    if (keyboardTarget.current) {
      updatePreview(sameTarget(keyboardTarget.current, originTarget(items, groups, String(event.active.id))) ? null : keyboardTarget.current);
      return;
    }
    const data = event.over?.data.current as DragData | undefined;
    if (!data || !event.over) { updatePreview(null); return; }
    const over: ExpressionOverTarget = data.kind === "group" ? { kind: "group", id: data.id } : {
      ...data,
      kind: "item",
      placement: (pointerPosition.current?.y ?? event.over.rect.top) > event.over.rect.top + event.over.rect.height / 2 ? "after" : "before"
    };
    updatePreview(getExpressionDropTarget(items, groups, String(event.active.id), over));
  }
  function end(event: DragEndEvent) {
    const target = previewRef.current;
    const id = String(event.active.id);
    if (!readOnly && dragStructure.current === structureKey && target && event.over && isExpressionMoveAllowed(items, groups, id, target.groupId)
      && !sameTarget(target, originTarget(items, groups, id))) {
      lastDropAnnouncement.current = `已放下。${describeTarget()}`;
      onMove(id, target.groupId, target.index);
    } else lastDropAnnouncement.current = "位置未改变。";
    reset();
  }

  const describeTarget = () => {
    const target = previewRef.current;
    if (!target) return "尚未改变位置。";
    const group = groups.find((entry) => entry.id === target.groupId);
    return `移入${group?.label ?? "条件组"}，第 ${target.index + 1} 个位置。`;
  };
  const value = useMemo(() => ({ items, groups, activeId, preview, readOnly }), [items, groups, activeId, preview, readOnly]);
  const setRootRef = useCallback((element: HTMLDivElement | null) => {
    rootRef.current = element;
    setRootElement(element);
  }, []);

  return <div ref={setRootRef} className="expression-drag-root" data-expression-dragging={activeId ? "true" : undefined}>
    <DndContext sensors={sensors} collisionDetection={collisionDetection} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      accessibility={{ screenReaderInstructions: { draggable: "按空格或回车拿起条件。上下键调整位置，右键移入下一组，左键移出当前组。再按空格或回车放下，Escape 取消。" }, announcements: {
        onDragStart: ({ active }) => `已拿起${items.find((item) => item.id === active.id)?.label ?? "条件"}。`,
        onDragOver: describeTarget,
        onDragMove: describeTarget,
        onDragEnd: () => lastDropAnnouncement.current,
        onDragCancel: () => "已取消移动，条件保持原位。"
      } }}
      onDragStart={(event) => {
        if (readOnly) return;
        const id = String(event.active.id);
        dragStructure.current = structureKey;
        lastDropAnnouncement.current = "位置未改变。";
        setActiveId(id);
        updatePreview(null);
        keyboardTarget.current = event.activatorEvent.type === "keydown" ? originTarget(items, groups, id) : null;
        setOverlayRoot(overlayTarget);
      }} onDragMove={move} onDragOver={move} onDragEnd={end} onDragCancel={reset}>
      <DragContext.Provider value={value}>{children}</DragContext.Provider>
      {overlayRoot ? createPortal(<DragOverlay dropAnimation={null} zIndex={1200}>
        {activeItem && !readOnly ? <div className="expression-drag-overlay" aria-hidden="true"><span>⠿</span>{activeItem.label}</div> : null}
      </DragOverlay>, overlayRoot) : null}
    </DndContext>
  </div>;
}

export function ExpressionDragGroup({ id, children, className = "", style }: { id: string; children: ReactNode; className?: string; style?: CSSProperties }) {
  const { groups, items, activeId, preview } = useExpressionDrag();
  const group = groups.find((entry) => entry.id === id);
  const crossGroup = preview?.groupId === id && items.find((entry) => entry.id === activeId)?.parentId !== id;
  return <SortableContext items={group?.children ?? []} strategy={verticalListSortingStrategy}>
    <div className={`expression-drag-group ${className}`} data-expression-group={id} data-drop-target={crossGroup || undefined} style={style}>
      {crossGroup ? <span className="expression-drag-target-label">移入此组 · {group?.label}</span> : null}
      {children}
    </div>
  </SortableContext>;
}

type SortableResult = ReturnType<typeof useSortable>;
const HandleContext = createContext<{ sortable: SortableResult; item: ExpressionDragItem | undefined; readOnly: boolean } | null>(null);

export function ExpressionSortableItem({ id, children, className = "", style }: { id: string; children: ReactNode; className?: string; style?: CSSProperties }) {
  const { items, groups, activeId, preview, readOnly } = useExpressionDrag();
  const item = items.find((entry) => entry.id === id);
  const sortable = useSortable({ id, disabled: readOnly, data: { kind: "item", id } satisfies DragData });
  const nextId = preview ? remainingChildren(groups, preview.groupId, activeId ?? "")[preview.index] : undefined;
  const before = nextId === id;
  return <HandleContext.Provider value={{ sortable, item, readOnly }}>
    <div ref={sortable.setNodeRef} className={`expression-sortable-item ${className}`} data-expression-item={id}
      data-drag-source={sortable.isDragging || undefined} data-drop-before={before || undefined}
      style={{ ...style, transform: sortable.isDragging ? undefined : CSS.Transform.toString(sortable.transform), transition: sortable.transition }}>
      {children}
    </div>
  </HandleContext.Provider>;
}

export function ExpressionDragHandle({ label, className = "" }: { label?: string; className?: string }) {
  const context = useContext(HandleContext);
  if (!context) throw new Error("ExpressionDragHandle must be inside ExpressionSortableItem.");
  const { sortable, item, readOnly } = context;
  return <button type="button" ref={sortable.setActivatorNodeRef} {...sortable.attributes} {...sortable.listeners}
    className={`expression-drag-handle ${className}`} disabled={readOnly} aria-label={label ?? `拖动${item?.label ?? "条件"}`}
    title="拖动排序；空格拿起后可使用方向键" aria-roledescription="可移动条件"><span aria-hidden="true">⠿</span></button>;
}

/** Append target remains available even for an empty draft group. */
export function ExpressionGroupDrop({ id }: { id: string }) {
  const { items, groups, activeId, preview, readOnly } = useExpressionDrag();
  const allowed = !!activeId && !readOnly && isExpressionMoveAllowed(items, groups, activeId, id);
  const { setNodeRef } = useDroppable({ id: groupDropId(id), disabled: !allowed, data: { kind: "group", id } satisfies DragData });
  const atEnd = preview?.groupId === id && preview.index === remainingChildren(groups, id, activeId ?? "").length;
  return <div ref={setNodeRef} className="expression-group-drop" data-expression-drop-group={id} data-drop-available={allowed || undefined}
    data-drop-before={atEnd || undefined} aria-hidden="true">{allowed ? "放到组末尾" : null}</div>;
}
