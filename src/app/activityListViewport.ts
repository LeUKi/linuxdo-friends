import type { VirtualItem } from "@tanstack/react-virtual";

export type ActivityListKey = string | number;

export interface ActivityListItemSnapshot<Key extends ActivityListKey = ActivityListKey> {
  key: Key;
  index: number;
  start: number;
  size: number;
  end: number;
}

export interface ActivityListSnapshot<Key extends ActivityListKey = ActivityListKey> {
  key: Key;
  index: number;
  offsetFromStickyViewport: number;
  scrollOffset: number;
  width: number;
  generation: number;
}

export interface ActivityListRestore<Key extends ActivityListKey = ActivityListKey> {
  key?: Key;
  index?: number;
  offset: number;
  reason: "top" | "anchor" | "none";
}

export interface ActivityListSnapshotInput<Item, Key extends ActivityListKey = ActivityListKey> {
  items: readonly Item[];
  getItemKey: (item: Item, index: number) => Key;
  isAnchorItem?: (item: Item, index: number) => boolean;
  virtualItems: readonly ActivityListItemSnapshot<Key>[];
  scrollOffset: number;
  stickyHeight: number;
  width: number;
  listStart?: number;
}

export interface ActivityListRestoreInput<Item, Key extends ActivityListKey = ActivityListKey> {
  items: readonly Item[];
  getItemKey: (item: Item, index: number) => Key;
  isAnchorItem?: (item: Item, index: number) => boolean;
  virtualItems: readonly ActivityListItemSnapshot<Key>[];
  scrollOffset: number;
  stickyHeight: number;
  width: number;
}

export interface ActivityListControllerOptions {
  estimateSize?: number;
  topUpdateThreshold?: number;
}

export interface VirtualActivityListController<Key extends ActivityListKey = ActivityListKey> {
  readonly generation: number;
  readonly snapshot: ActivityListSnapshot<Key> | null;
  getRevision(): number;
  isActive(): boolean;
  subscribe(listener: () => void): () => void;
  beforeHide(capture: () => void): () => void;
  setActive(active: boolean): void;
  requestTop(): void;
  cancelRestore(): void;
  clear(): void;
  resetForWidth(width: number): boolean;
  measure(key: Key, measuredSize: number | undefined, estimateSize?: number): number;
  estimate(key: Key, estimateSize?: number): number;
  takeSnapshot<Item>(input: ActivityListSnapshotInput<Item, Key>): ActivityListSnapshot<Key> | null;
  resolveRestore<Item>(input: ActivityListRestoreInput<Item, Key>): ActivityListRestore<Key>;
}

const DEFAULT_ESTIMATE_SIZE = 112;
const DEFAULT_TOP_UPDATE_THRESHOLD = 32;

export function createVirtualActivityListController<Key extends ActivityListKey = ActivityListKey>(
  options: ActivityListControllerOptions = {}
): VirtualActivityListController<Key> {
  return new ActivityListViewportController<Key>(options);
}

export function virtualItemSnapshot<Key extends ActivityListKey>(
  item: VirtualItem,
  key: Key
): ActivityListItemSnapshot<Key> {
  return {
    key,
    index: item.index,
    start: item.start,
    size: item.size,
    end: item.end
  };
}

class ActivityListViewportController<Key extends ActivityListKey> implements VirtualActivityListController<Key> {
  private active = true;
  private pendingTop = true;
  private lastWidth = 0;
  private readonly estimateSizeValue: number;
  private readonly topUpdateThreshold: number;
  private readonly heightCache = new Map<Key, number>();
  private orderedKeys: Key[] = [];
  private snapshotKeys: Key[] = [];
  private itemSource: readonly unknown[] | null = null;
  private keySource: unknown = null;
  private keyIndexes = new Map<Key, number>();
  private atTop = true;
  private snapshotValue: ActivityListSnapshot<Key> | null = null;
  private generationValue = 0;
  private revision = 0;
  private readonly listeners = new Set<() => void>();
  private readonly captures = new Set<() => void>();

  constructor(options: ActivityListControllerOptions) {
    this.estimateSizeValue = positiveOrFallback(options.estimateSize, DEFAULT_ESTIMATE_SIZE);
    this.topUpdateThreshold = positiveOrFallback(options.topUpdateThreshold, DEFAULT_TOP_UPDATE_THRESHOLD);
  }

  get generation() {
    return this.generationValue;
  }

  get snapshot() {
    return this.snapshotValue;
  }

  getRevision = () => this.revision;

  isActive = () => this.active;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  beforeHide = (capture: () => void) => {
    this.captures.add(capture);
    return () => { this.captures.delete(capture); };
  };

  setActive(active: boolean) {
    if (this.active === active) return;
    if (!active) for (const capture of this.captures) capture();
    this.active = active;
    if (active) this.notify();
  }

  requestTop() {
    this.pendingTop = true;
    this.atTop = true;
    this.snapshotValue = null;
    this.notify();
  }

  cancelRestore() {
    this.pendingTop = false;
    this.atTop = false;
  }

  clear() {
    this.pendingTop = false;
    this.snapshotValue = null;
    this.snapshotKeys = [];
    this.orderedKeys = [];
    this.itemSource = null;
    this.keyIndexes.clear();
    this.heightCache.clear();
    this.atTop = true;
    this.notify();
  }

  resetForWidth(width: number) {
    const normalized = Math.round(width);
    if (normalized <= 0 || normalized === this.lastWidth) return false;
    if (this.lastWidth > 0) {
      this.heightCache.clear();
      this.generationValue += 1;
      this.notify();
    }
    this.lastWidth = normalized;
    return this.lastWidth > 0;
  }

  measure(key: Key, measuredSize: number | undefined, estimateSize?: number) {
    if (measuredSize !== undefined && measuredSize > 0) {
      const rounded = Math.ceil(measuredSize);
      this.heightCache.set(key, rounded);
      return rounded;
    }
    return this.estimate(key, estimateSize);
  }

  estimate(key: Key, estimateSize?: number) {
    return this.heightCache.get(key) ?? positiveOrFallback(estimateSize, this.estimateSizeValue);
  }

  takeSnapshot<Item>(input: ActivityListSnapshotInput<Item, Key>) {
    if (!this.active || input.items.length === 0 || input.virtualItems.length === 0) return this.snapshotValue;
    this.updateItems(input.items, input.getItemKey);
    if (input.scrollOffset + input.stickyHeight <= (input.listStart ?? input.stickyHeight) + this.topUpdateThreshold) {
      this.atTop = true;
      this.snapshotValue = null;
      this.pendingTop = false;
      return null;
    }
    this.pendingTop = false;
    this.atTop = false;
    const anchorLine = input.scrollOffset + input.stickyHeight;
    const visible = input.virtualItems.find((item) => {
      const source = input.items[item.index];
      return source !== undefined && (input.isAnchorItem?.(source, item.index) ?? true) && item.size > 0 && item.end > anchorLine;
    });
    if (!visible) return this.snapshotValue;
    this.snapshotKeys = this.orderedKeys;
    this.snapshotValue = {
      key: visible.key,
      index: visible.index,
      offsetFromStickyViewport: visible.start - anchorLine,
      scrollOffset: input.scrollOffset,
      width: input.width,
      generation: this.generationValue
    };
    return this.snapshotValue;
  }

  resolveRestore<Item>(input: ActivityListRestoreInput<Item, Key>): ActivityListRestore<Key> {
    if (!this.active) return { offset: input.scrollOffset, reason: "none" };
    this.updateItems(input.items, input.getItemKey);
    if (this.pendingTop || this.atTop) {
      this.pendingTop = false;
      this.snapshotValue = null;
      return { offset: 0, reason: "top" };
    }
    const snapshot = this.snapshotValue;
    if (!snapshot || input.items.length === 0) return { offset: input.scrollOffset, reason: "none" };
    const resolved = resolveSnapshotKey({
      keys: this.orderedKeys,
      previousKeys: this.snapshotKeys,
      keyIndexes: this.keyIndexes,
      snapshotKey: snapshot.key,
      snapshotIndex: snapshot.index,
      items: input.items,
      isAnchorItem: input.isAnchorItem
    });
    if (!resolved) {
      this.snapshotValue = null;
      return { offset: input.scrollOffset, reason: "none" };
    }
    const virtualItem = input.virtualItems.find((item) => item.index === resolved.index);
    const start = virtualItem?.start ?? snapshot.offsetFromStickyViewport + snapshot.scrollOffset + input.stickyHeight;
    return {
      key: resolved.key,
      index: resolved.index,
      offset: Math.max(0, Math.round(start - input.stickyHeight - snapshot.offsetFromStickyViewport)),
      reason: "anchor"
    };
  }

  private updateItems<Item>(items: readonly Item[], getItemKey: (item: Item, index: number) => Key) {
    if (this.itemSource === items && this.keySource === getItemKey) return;
    this.itemSource = items;
    this.keySource = getItemKey;
    this.orderedKeys = items.map(getItemKey);
    this.keyIndexes = new Map(this.orderedKeys.map((key, index) => [key, index]));
    for (const key of this.heightCache.keys()) if (!this.keyIndexes.has(key)) this.heightCache.delete(key);
  }

  private notify() {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }
}

function resolveSnapshotKey<Item, Key extends ActivityListKey>({
  keys,
  previousKeys,
  keyIndexes,
  snapshotKey,
  snapshotIndex,
  items,
  isAnchorItem
}: {
  keys: readonly Key[];
  previousKeys: readonly Key[];
  keyIndexes: ReadonlyMap<Key, number>;
  snapshotKey: Key;
  snapshotIndex: number;
  items: readonly Item[];
  isAnchorItem?: (item: Item, index: number) => boolean;
}) {
  const exactIndex = keyIndexes.get(snapshotKey) ?? -1;
  if (exactIndex >= 0 && (isAnchorItem?.(items[exactIndex], exactIndex) ?? true)) return { key: snapshotKey, index: exactIndex };
  const previousIndex = previousKeys.indexOf(snapshotKey);
  const startingIndex = previousIndex >= 0 ? previousIndex : snapshotIndex;
  for (let index = startingIndex; index < previousKeys.length; index += 1) {
    const key = previousKeys[index];
    const nextIndex = keyIndexes.get(key) ?? -1;
    if (nextIndex >= 0 && (isAnchorItem?.(items[nextIndex], nextIndex) ?? true)) return { key, index: nextIndex };
  }
  for (let index = Math.min(startingIndex, previousKeys.length - 1); index >= 0; index -= 1) {
    const key = previousKeys[index];
    const nextIndex = keyIndexes.get(key) ?? -1;
    if (nextIndex >= 0 && (isAnchorItem?.(items[nextIndex], nextIndex) ?? true)) return { key, index: nextIndex };
  }
  return null;
}

function positiveOrFallback(value: number | undefined, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
