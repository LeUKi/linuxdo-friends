import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  defaultRangeExtractor,
  measureElement,
  useVirtualizer,
  useWindowVirtualizer,
  type Range,
  type VirtualItem,
  type Virtualizer
} from "@tanstack/react-virtual";
import {
  createVirtualActivityListController,
  virtualItemSnapshot,
  type ActivityListKey,
  type VirtualActivityListController
} from "./activityListViewport";

export interface VirtualActivityListRenderContext<Item> {
  item: Item;
  index: number;
  measureRef: (node: HTMLDivElement | null) => void;
  virtualRow: VirtualItem;
  isFocusKeeper: boolean;
}

export interface VirtualActivityListProps<Item, Key extends ActivityListKey = ActivityListKey> {
  items: readonly Item[];
  getItemKey: (item: Item, index: number) => Key;
  renderItem: (context: VirtualActivityListRenderContext<Item>) => React.ReactNode;
  controller?: VirtualActivityListController<Key>;
  isAnchorItem?: (item: Item, index: number) => boolean;
  scrollTarget?: Window | HTMLElement | null | (() => Window | HTMLElement | null);
  listTopRef?: React.RefObject<HTMLElement | null>;
  fallbackFocusRef?: React.RefObject<HTMLElement | null>;
  getStickyHeight?: () => number;
  estimateSize?: (item: Item, index: number) => number;
  className?: string;
  label?: string;
}

const DEFAULT_GAP = 8;
const DEFAULT_ESTIMATE_SIZE = 112;
const RESTORE_EPSILON = 1;

export function VirtualActivityList<Item, Key extends ActivityListKey = ActivityListKey>(props: VirtualActivityListProps<Item, Key>) {
  const target = resolveScrollTarget(props.scrollTarget);
  if (target === window) return <WindowVirtualActivityList {...props} scrollWindow={target} />;
  return <ElementVirtualActivityList {...props} scrollElement={target instanceof HTMLElement ? target : null} />;
}

function WindowVirtualActivityList<Item, Key extends ActivityListKey>({
  scrollWindow: _scrollWindow,
  ...props
}: VirtualActivityListProps<Item, Key> & { scrollWindow: Window }) {
  const state = useVirtualActivityListState(props);
  const virtualizer = useWindowVirtualizer<HTMLDivElement>({
    count: props.items.length,
    estimateSize: state.estimateSize,
    getItemKey: state.getVirtualKey,
    gap: DEFAULT_GAP,
    measureElement: state.measureElement,
    useAnimationFrameWithResizeObserver: true,
    overscan: 5,
    rangeExtractor: state.rangeExtractor,
    scrollMargin: state.scrollMargin
  });
  useVirtualActivityListEffects(props, state, virtualizer);
  return renderVirtualList(props, state, virtualizer);
}

function ElementVirtualActivityList<Item, Key extends ActivityListKey>({
  scrollElement,
  ...props
}: VirtualActivityListProps<Item, Key> & { scrollElement: HTMLElement | null }) {
  const state = useVirtualActivityListState(props);
  const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: props.items.length,
    estimateSize: state.estimateSize,
    getItemKey: state.getVirtualKey,
    gap: DEFAULT_GAP,
    getScrollElement: () => scrollElement,
    measureElement: state.measureElement,
    useAnimationFrameWithResizeObserver: true,
    overscan: 5,
    rangeExtractor: state.rangeExtractor,
    scrollMargin: state.scrollMargin
  });
  useVirtualActivityListEffects(props, state, virtualizer);
  return renderVirtualList(props, state, virtualizer);
}

function useVirtualActivityListState<Item, Key extends ActivityListKey>({
  controller: providedController,
  estimateSize: estimateSizeProp,
  fallbackFocusRef,
  getItemKey,
  getStickyHeight,
  isAnchorItem,
  items,
  listTopRef,
  scrollTarget
}: VirtualActivityListProps<Item, Key>) {
  const ownedController = useRef<VirtualActivityListController<Key> | null>(null);
  if (!ownedController.current) ownedController.current = createVirtualActivityListController<Key>({ estimateSize: DEFAULT_ESTIMATE_SIZE });
  const controller = providedController ?? ownedController.current;
  const controllerRevision = useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.getRevision(),
    () => controller.getRevision()
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const focusedKeyRef = useRef<Key | null>(null);
  const focusedControlIndexRef = useRef(0);
  const focusGenerationRef = useRef(0);
  const mountedRef = useRef(false);
  const restoringRef = useRef(false);
  const restoreCancelledRef = useRef(false);
  const restoreGenerationRef = useRef(0);
  const [focusedKey, setFocusedKey] = useState<Key | null>(null);
  const [viewportState, setViewportState] = useState({ scrollMargin: 0, stickyHeight: 0, topOffset: 0, width: 0 });
  const keyIndex = useMemo(() => new Map(items.map((item, index) => [getItemKey(item, index), index] as const)), [items, getItemKey]);

  const getVirtualKey = useCallback((index: number) => {
    const item = items[index];
    return item === undefined ? index : getItemKey(item, index);
  }, [items, getItemKey]);

  const estimateSize = useCallback((index: number) => {
    const key = getVirtualKey(index) as Key;
    const item = items[index];
    return controller.estimate(key, item === undefined ? DEFAULT_ESTIMATE_SIZE : estimateSizeProp?.(item, index));
  }, [controller, estimateSizeProp, getVirtualKey, items]);

  const measure = useCallback((element: HTMLDivElement, entry: ResizeObserverEntry | undefined, instance: Virtualizer<any, HTMLDivElement>) => {
    const index = Number(element.dataset.index);
    const key = getVirtualKey(index) as Key;
    const measured = element.hidden || !controller.isActive() ? undefined : measureElement(element, entry, instance);
    return controller.measure(key, measured && measured > 0 ? measured : undefined, estimateSize(index));
  }, [controller, estimateSize, getVirtualKey]);

  const rangeExtractor = useCallback((range: Range) => {
    const indexes = new Set(defaultRangeExtractor(range));
    if (focusedKey !== null) {
      const index = keyIndex.get(focusedKey);
      if (index !== undefined) {
        indexes.add(index);
        if (index > 0) indexes.add(index - 1);
        if (index < items.length - 1) indexes.add(index + 1);
      }
    }
    return [...indexes].sort((left, right) => left - right);
  }, [focusedKey, items.length, keyIndex]);

  const updateViewportState = useCallback(() => {
    const root = rootRef.current;
    if (!controller.isActive() || !root || root.getBoundingClientRect().width <= 0) return;
    const target = resolveScrollTarget(scrollTarget);
    const listTop = listTopRef?.current ?? root;
    const stickyHeight = getStickyHeight?.() ?? stickyHeightFor(root);
    const scrollMargin = root ? listOffsetForTarget(root, target) : 0;
    const topOffset = listTop ? listOffsetForTarget(listTop, target) : scrollMargin;
    const width = Math.round(root?.getBoundingClientRect().width || root?.clientWidth || 0);
    controller.resetForWidth(width);
    setViewportState((current) =>
      current.scrollMargin === scrollMargin && current.stickyHeight === stickyHeight && current.topOffset === topOffset && current.width === width
        ? current
        : { scrollMargin, stickyHeight, topOffset, width }
    );
  }, [controller, getStickyHeight, listTopRef, scrollTarget]);

  const onFocusCapture = useCallback((event: React.FocusEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-virtual-activity-key]");
    if (!row) return;
    const index = Number(row.dataset.index);
    const matched = items[index];
    if (!matched) return;
    const itemKey = getItemKey(matched, index);
    focusedKeyRef.current = itemKey;
    focusedControlIndexRef.current = Math.max(0, tabbableElements(row).indexOf(event.target as HTMLElement));
    setFocusedKey(itemKey);
  }, [getItemKey, items]);

  const onKeyDownCapture = useCallback((event: React.KeyboardEvent) => {
    if (event.key !== "Tab") return;
    const active = event.target instanceof HTMLElement ? event.target : null;
    const row = active?.closest<HTMLElement>("[data-virtual-activity-key]");
    if (!active || !row) return;
    const index = Number(row.dataset.index);
    const direction = event.shiftKey ? -1 : 1;
    if (index < 0) return;
    if ((direction < 0 && index === 0) || (direction > 0 && index === items.length - 1)) return;
    const controls = tabbableElements(row);
    const edge = direction < 0 ? controls[0] : controls[controls.length - 1];
    if (edge !== active) return;
    const nextItem = items[index + direction];
    if (!nextItem) return;
    const nextKey = getItemKey(nextItem, index + direction);
    focusedKeyRef.current = nextKey;
    setFocusedKey(nextKey);
    event.preventDefault();
    event.stopPropagation();
    const generation = ++focusGenerationRef.current;
    requestAnimationFrame(() => {
      if (!mountedRef.current || generation !== focusGenerationRef.current) return;
      const nextRow = rootRef.current?.querySelector<HTMLElement>(`[data-virtual-activity-key="${cssEscape(String(nextKey))}"]`);
      const nextControls = nextRow ? tabbableElements(nextRow) : [];
      (direction < 0 ? nextControls[nextControls.length - 1] : nextControls[0])?.focus();
    });
  }, [getItemKey, items]);

  const focusFallback = useCallback(() => {
    fallbackFocusRef?.current?.focus();
  }, [fallbackFocusRef]);

  const cancelRestore = useCallback(() => {
    restoreCancelledRef.current = true;
    restoreGenerationRef.current += 1;
    restoringRef.current = false;
    controller.cancelRestore();
  }, [controller]);

  return {
    cancelRestore,
    controller,
    controllerRevision,
    estimateSize,
    focusFallback,
    focusedKey,
    focusedControlIndexRef,
    focusedKeyRef,
    focusGenerationRef,
    getVirtualKey,
    innerRef,
    measureElement: measure,
    mountedRef,
    onFocusCapture,
    onKeyDownCapture,
    rangeExtractor,
    restoringRef,
    restoreCancelledRef,
    restoreGenerationRef,
    rootRef,
    scrollMargin: viewportState.scrollMargin,
    setFocusedKey,
    stickyHeight: viewportState.stickyHeight,
    topOffset: viewportState.topOffset,
    updateViewportState,
    width: viewportState.width
  };
}

function useVirtualActivityListEffects<Item, Key extends ActivityListKey>(
  props: VirtualActivityListProps<Item, Key>,
  state: ReturnType<typeof useVirtualActivityListState<Item, Key>>,
  virtualizer: Virtualizer<any, HTMLDivElement>
) {
  const { getItemKey, isAnchorItem, items, scrollTarget } = props;
  const {
    cancelRestore,
    controller,
    controllerRevision,
    focusFallback,
    focusedControlIndexRef,
    focusedKeyRef,
    focusGenerationRef,
    mountedRef,
    getVirtualKey,
    restoreCancelledRef,
    restoreGenerationRef,
    restoringRef,
    scrollMargin,
    setFocusedKey,
    stickyHeight,
    topOffset,
    updateViewportState,
    width
  } = state;
  const previousItemsRef = useRef(items);
  const measuredGenerationRef = useRef(controller.generation);
  const captureBeforeUnmountRef = useRef<() => void>(() => {});

  const captureReadingPosition = useCallback(() => {
    if (restoringRef.current || !controller.isActive() || width <= 0) return;
    controller.takeSnapshot({
      items, getItemKey, isAnchorItem, stickyHeight, width, listStart: scrollMargin,
      scrollOffset: currentScrollOffset(scrollTarget, virtualizer.scrollOffset ?? 0),
      virtualItems: virtualizer.getVirtualItems().map((item) => virtualItemSnapshot(item, getVirtualKey(item.index) as Key))
    });
  }, [controller, getItemKey, getVirtualKey, isAnchorItem, items, restoringRef, scrollMargin, scrollTarget, stickyHeight, virtualizer, width]);
  useLayoutEffect(() => { captureBeforeUnmountRef.current = captureReadingPosition; });

  useLayoutEffect(() => controller.beforeHide(captureReadingPosition), [controller, captureReadingPosition]);
  useEffect(() => {
    const target = resolveScrollTarget(scrollTarget);
    // TanStack only notifies React when its visible range changes. Capture
    // within-row scrolling too, without rendering or walking the full list.
    target?.addEventListener("scroll", captureReadingPosition, { passive: true });
    return () => target?.removeEventListener("scroll", captureReadingPosition);
  }, [captureReadingPosition, scrollTarget]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      captureBeforeUnmountRef.current();
      mountedRef.current = false;
      focusGenerationRef.current += 1;
      restoreGenerationRef.current += 1;
      restoringRef.current = false;
    };
  }, [focusGenerationRef, mountedRef, restoreGenerationRef, restoringRef]);

  useLayoutEffect(() => {
    updateViewportState();
    const root = state.rootRef.current;
    const listTop = props.listTopRef?.current;
    const sticky = stickyElementFor(root);
    let viewportFrame = 0;
    // Row measurements change this observer's ancestors. Defer the resulting
    // React/scroll updates beyond ResizeObserver delivery so the two observers
    // cannot resize each other's already-delivered targets in the same cycle.
    const scheduleViewportUpdate = () => {
      if (viewportFrame) return;
      viewportFrame = requestAnimationFrame(() => {
        viewportFrame = 0;
        updateViewportState();
      });
    };
    const resizeObserver = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(scheduleViewportUpdate);
    if (root instanceof Element) resizeObserver?.observe(root);
    if (listTop instanceof Element && listTop !== root) resizeObserver?.observe(listTop);
    if (sticky instanceof Element) resizeObserver?.observe(sticky);
    if (typeof window !== "undefined") window.addEventListener("resize", updateViewportState);
    return () => {
      resizeObserver?.disconnect();
      cancelAnimationFrame(viewportFrame);
      if (typeof window !== "undefined") window.removeEventListener("resize", updateViewportState);
    };
  }, [controllerRevision, props.listTopRef, state.rootRef, updateViewportState]);

  useLayoutEffect(() => {
    if (!controller.isActive()) return;
    if (measuredGenerationRef.current !== controller.generation) {
      measuredGenerationRef.current = controller.generation;
      virtualizer.measure();
    }
    state.rootRef.current?.querySelectorAll<HTMLDivElement>("[data-index]").forEach(virtualizer.measureElement);
  }, [controller, controller.generation, controllerRevision, virtualizer, state.rootRef]);

  useEffect(() => {
    const target = resolveScrollTarget(scrollTarget);
    const element = target === window ? window : target;
    if (!element) return;
    element.addEventListener("pointerdown", cancelRestore, { passive: true });
    element.addEventListener("wheel", cancelRestore, { passive: true });
    element.addEventListener("touchstart", cancelRestore, { passive: true });
    element.addEventListener("keydown", cancelRestore);
    return () => {
      element.removeEventListener("pointerdown", cancelRestore);
      element.removeEventListener("wheel", cancelRestore);
      element.removeEventListener("touchstart", cancelRestore);
      element.removeEventListener("keydown", cancelRestore);
    };
  }, [cancelRestore, scrollTarget]);

  useLayoutEffect(() => {
    const previousItems = previousItemsRef.current;
    previousItemsRef.current = items;
    const deletedFocusedKey =
      focusedKeyRef.current !== null && !items.some((item, index) => getItemKey(item, index) === focusedKeyRef.current)
        ? focusedKeyRef.current
        : null;
    if (deletedFocusedKey !== null) {
      const deletedIndex = previousItems.findIndex((item, index) => getItemKey(item, index) === deletedFocusedKey);
      const nextIndex = Math.min(Math.max(0, deletedIndex), items.length - 1);
      const nextItem = items[nextIndex];
      if (nextItem) {
        const nextKey = getItemKey(nextItem, nextIndex);
        focusedKeyRef.current = nextKey;
        setFocusedKey(nextKey);
        const controlIndex = focusedControlIndexRef.current;
        const generation = ++focusGenerationRef.current;
        requestAnimationFrame(() => {
          if (!mountedRef.current || generation !== focusGenerationRef.current) return;
          const row = state.rootRef.current?.querySelector<HTMLElement>(`[data-virtual-activity-key="${cssEscape(String(nextKey))}"]`) ?? null;
          const controls = tabbableElements(row);
          controls[Math.min(controlIndex, controls.length - 1)]?.focus();
        });
      } else {
        focusedKeyRef.current = null;
        setFocusedKey(null);
        focusFallback();
      }
    }
  }, [focusFallback, focusedControlIndexRef, focusedKeyRef, focusGenerationRef, getItemKey, items, mountedRef, setFocusedKey, state.rootRef]);

  useLayoutEffect(() => {
    // Activity recreates layout effects after revealing the retained tree. Do
    // not resolve from a hidden/zero viewport or from the other tab's offset.
    if (!controller.isActive() || width <= 0) return;
    restoreCancelledRef.current = false;
    const generation = ++restoreGenerationRef.current;
    const scrollOffset = currentScrollOffset(scrollTarget, virtualizer.scrollOffset ?? 0);
    const restore = controller.resolveRestore({
      items, getItemKey, isAnchorItem, scrollOffset, stickyHeight, width,
      virtualItems: virtualizer.getVirtualItems().map((item) => virtualItemSnapshot(item, getVirtualKey(item.index) as Key))
    });
    if (restore.reason === "none") return;
    const anchorOffset = controller.snapshot?.offsetFromStickyViewport ?? 0;
    let frame = 0;
    let attempts = 0;
    let stableFrames = 0;
    restoringRef.current = true;
    const correct = () => {
      if (!mountedRef.current || !controller.isActive() || generation !== restoreGenerationRef.current) return;
      const currentOffset = currentScrollOffset(scrollTarget, virtualizer.scrollOffset ?? 0);
      virtualizer.getVirtualItems();
      // Use the public measurement cache's un-clamped start. An aligned scroll
      // offset clamps near the end before subtracting our sticky-header offset.
      const measurement = restore.index === undefined ? undefined : virtualizer.measurementsCache[restore.index];
      const targetOffset = restore.reason === "top"
        ? topRestoreOffset(props.listTopRef?.current ?? state.rootRef.current, scrollTarget, topOffset, stickyHeight)
        : (measurement?.start ?? restore.offset + stickyHeight + anchorOffset) - stickyHeight - anchorOffset;
      const offset = Math.max(0, targetOffset);
      const delta = offset - currentOffset;
      stableFrames = Math.abs(delta) <= RESTORE_EPSILON ? stableFrames + 1 : 0;
      if (stableFrames === 0) scrollTargetToOffset(scrollTarget, offset);
      // Let newly mounted rows measure, then correct using the same immutable
      // anchor. Saving an intermediate frame would turn estimation error into
      // the next reading position.
      if (++attempts < 12 && stableFrames < 2) frame = requestAnimationFrame(correct);
      else {
        restoringRef.current = false;
        saveSnapshot();
      }
    };
    const saveSnapshot = () => controller.takeSnapshot({
      items, getItemKey, isAnchorItem, stickyHeight, width, listStart: scrollMargin,
      scrollOffset: currentScrollOffset(scrollTarget, virtualizer.scrollOffset ?? 0),
      virtualItems: virtualizer.getVirtualItems().map((item) => virtualItemSnapshot(item, getVirtualKey(item.index) as Key))
    });
    correct();
    return () => {
      cancelAnimationFrame(frame);
      if (generation === restoreGenerationRef.current) {
        restoreGenerationRef.current += 1;
        restoringRef.current = false;
      }
    };
  }, [controller, controllerRevision, getItemKey, getVirtualKey, isAnchorItem, items, mountedRef, restoreGenerationRef, restoreCancelledRef, restoringRef, scrollMargin, scrollTarget, stickyHeight, topOffset, virtualizer, width]);

  useLayoutEffect(captureReadingPosition);
}

function renderVirtualList<Item, Key extends ActivityListKey>(
  props: VirtualActivityListProps<Item, Key>,
  state: ReturnType<typeof useVirtualActivityListState<Item, Key>>,
  virtualizer: Virtualizer<any, HTMLDivElement>
) {
  const rows = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  return (
    <div
      ref={state.rootRef}
      className={`virtual-activity-list${props.className ? ` ${props.className}` : ""}`}
      role="list"
      aria-label={props.label}
      onFocusCapture={state.onFocusCapture}
      onBlurCapture={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
          state.focusedKeyRef.current = null;
          state.setFocusedKey(null);
          state.focusGenerationRef.current += 1;
        }
      }}
      onKeyDownCapture={state.onKeyDownCapture}
    >
      <div ref={state.innerRef} className="virtual-activity-spacer" style={{ height: `${totalSize}px` }}>
        {rows.map((virtualRow) => {
          const item = props.items[virtualRow.index];
          if (item === undefined) return null;
          const key = props.getItemKey(item, virtualRow.index);
          return (
            <div
              className="virtual-activity-row"
              data-index={virtualRow.index}
              data-virtual-activity-key={String(key)}
              key={key}
              ref={virtualizer.measureElement}
              role="listitem"
              aria-posinset={virtualRow.index + 1}
              aria-setsize={props.items.length}
              style={{ transform: `translate3d(0, ${virtualRow.start - state.scrollMargin}px, 0)` }}
            >
              {props.renderItem({
                item,
                index: virtualRow.index,
                measureRef: virtualizer.measureElement,
                virtualRow,
                isFocusKeeper: state.focusedKey === key
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function resolveScrollTarget(target: VirtualActivityListProps<unknown>["scrollTarget"]) {
  if (typeof target === "function") return target();
  if (target) return target;
  return typeof window === "undefined" ? null : window;
}

function stickyHeightFor(element: HTMLElement | null) {
  return stickyElementFor(element)?.getBoundingClientRect().height ?? 0;
}

function stickyElementFor(element: HTMLElement | null) {
  const root = element?.getRootNode();
  return (
    root instanceof Document || root instanceof ShadowRoot
      ? root.querySelector<HTMLElement>(".sticky-top")
      : typeof document === "undefined"
        ? null
        : document.querySelector<HTMLElement>(".sticky-top")
  );
}

function listOffsetForTarget(element: HTMLElement, target: Window | HTMLElement | null) {
  if (target instanceof HTMLElement) {
    return element.getBoundingClientRect().top - target.getBoundingClientRect().top + target.scrollTop;
  }
  return element.getBoundingClientRect().top + (typeof window === "undefined" ? 0 : window.scrollY);
}

function currentScrollOffset(target: VirtualActivityListProps<unknown>["scrollTarget"], fallback: number) {
  const element = resolveScrollTarget(target);
  if (element === window) return window.scrollY;
  if (element instanceof HTMLElement) return element.scrollTop;
  return fallback;
}

function topRestoreOffset(element: HTMLElement | null, target: VirtualActivityListProps<unknown>["scrollTarget"], fallbackTopOffset: number, fallbackStickyHeight: number) {
  const resolvedTarget = resolveScrollTarget(target);
  const topOffset = element ? listOffsetForTarget(element, resolvedTarget) : fallbackTopOffset;
  const stickyHeight = stickyHeightFor(element) || fallbackStickyHeight;
  return Math.max(0, topOffset - stickyHeight - DEFAULT_GAP);
}

function scrollTargetToOffset(target: VirtualActivityListProps<unknown>["scrollTarget"], offset: number) {
  const element = resolveScrollTarget(target);
  if (element === window) {
    window.scrollTo({ top: offset, behavior: "auto" });
    return;
  }
  element?.scrollTo({ top: offset, behavior: "auto" });
}

function tabbableElements(root: HTMLElement | null) {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex]")].filter((element) => {
    if (element.tabIndex < 0 || element.hidden) return false;
    const disabled = "disabled" in element && Boolean((element as HTMLButtonElement).disabled);
    return !disabled;
  });
}

function cssEscape(value: string) {
  return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(value) : value.replace(/["\\]/g, "\\$&");
}
