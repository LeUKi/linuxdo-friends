import React, { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { EmojiCatalogEntry } from "../domain/emojiCatalog";
import { EmojiImage, useEmojiImage } from "./EmojiImage";
import { prioritizeEmojiImages } from "./emojiImageResources";
import { buildEmojiPickerLayout, emojiGroupLabel, emojiPickerVisibleRows, EMOJI_PICKER_HEIGHT, moveEmojiPicker, type EmojiPickerDirection } from "./emojiPickerLayout";
import "../styles/parts/08-emoji-picker.css";

export interface EmojiPickerHandle {
  move(direction: EmojiPickerDirection): boolean;
  accept(): boolean;
}
export interface EmojiPickerPanelProps {
  entries: readonly EmojiCatalogEntry[];
  value: string;
  query: string;
  onQueryChange?: (query: string) => void;
  onSelect: (name: string) => void;
  readOnly?: boolean;
  focusMode?: "panel" | "editor";
  onActiveDescendantChange?: (activeId: string | undefined, gridId: string) => void;
}

export const EmojiPickerPanel = forwardRef<EmojiPickerHandle, EmojiPickerPanelProps>(function EmojiPickerPanel({ entries, value, query, onQueryChange, onSelect, readOnly = false, focusMode = "panel", onActiveDescendantChange }, forwardedRef) {
  const id = useId().replace(/:/g, "");
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ columns: 7, height: EMOJI_PICKER_HEIGHT });
  const [scrollTop, setScrollTop] = useState(0);
  const [activeName, setActiveName] = useState<string | undefined>(value || undefined);
  const layout = useMemo(() => buildEmojiPickerLayout(entries, query, size.columns), [entries, query, size.columns]);
  const visibleRows = useMemo(() => emojiPickerVisibleRows(layout, scrollTop, size.height), [layout, scrollTop, size.height]);
  const preview = entries.find((entry) => entry.name === activeName) ?? entries.find((entry) => entry.name === value) ?? (value ? { name: value, group: "自定义名称" } : undefined);
  const visibleEntries = useMemo(() => visibleRows.flatMap((row) => row.type === "images" ? row.entries : []), [visibleRows]);
  const priorityKey = JSON.stringify([preview?.name, preview?.url, ...visibleEntries.flatMap((entry) => [entry.name, entry.url])]);
  useEffect(() => { prioritizeEmojiImages(preview ? [preview, ...visibleEntries] : visibleEntries); }, [priorityKey]);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth || 308;
      const height = element.clientHeight || EMOJI_PICKER_HEIGHT;
      const columns = Math.max(1, Math.min(10, Math.floor(width / 44)));
      setSize((previous) => previous.columns === columns && previous.height === height ? previous : { columns, height });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, []);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
    setScrollTop(0);
  }, [query]);
  useEffect(() => { setActiveName(value || undefined); }, [value]);
  useEffect(() => {
    setActiveName((current) => current && (layout.positions.has(current) || (focusMode === "panel" && !query && current === value)) ? current : layout.positions.has(value) ? value : layout.entries[0]?.name);
  }, [layout, value, query, focusMode]);

  const activate = useCallback((name: string, ensureVisible: boolean) => {
    setActiveName(name);
    const position = layout.positions.get(name);
    const element = viewport.current;
    if (!ensureVisible || !position || !element) return;
    const row = layout.rows[position.row];
    let top = element.scrollTop;
    if (row.top < top) top = row.top;
    else if (row.top + row.height > top + size.height) top = row.top + row.height - size.height;
    element.scrollTop = top;
    setScrollTop(top);
  }, [layout, size.height]);
  const move = useCallback((direction: EmojiPickerDirection) => {
    const next = moveEmojiPicker(layout, activeName, direction, size.height);
    if (!next) return false;
    activate(next, true);
    return true;
  }, [layout, activeName, size.height, activate]);
  const accept = useCallback(() => {
    if (readOnly || !activeName || !layout.positions.has(activeName)) return false;
    onSelect(activeName);
    return true;
  }, [readOnly, activeName, layout, onSelect]);
  useImperativeHandle(forwardedRef, () => ({ move, accept }), [move, accept]);

  function onKeyDown(event: React.KeyboardEvent) {
    if (focusMode === "editor" || readOnly || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const directions: Record<string, EmojiPickerDirection> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", Home: event.ctrlKey || event.metaKey ? "first" : "home", End: event.ctrlKey || event.metaKey ? "last" : "end", PageUp: "pageUp", PageDown: "pageDown" };
    const handled = directions[event.key] ? move(directions[event.key]) : (event.key === "Enter" || event.key === " ") && accept();
    if (handled) { event.preventDefault(); event.stopPropagation(); }
  }
  const activeIndex = activeName ? layout.positions.get(activeName)?.index : undefined;
  const activeVisible = activeName && visibleEntries.some((entry) => entry.name === activeName);
  useEffect(() => { onActiveDescendantChange?.(activeVisible ? `${id}-emoji-${activeIndex}` : undefined, id); }, [activeVisible, activeIndex, id, onActiveDescendantChange]);
  return <section className="emoji-picker-panel" aria-label="分组表情选择器" data-focus-mode={focusMode} onMouseDown={(event) => { if (focusMode === "editor") event.preventDefault(); }}>
    {onQueryChange ? <label className="emoji-picker-search"><span>搜索表情</span><input aria-label="搜索表情名称或分组" placeholder="按名称或分组搜索" value={query} onChange={(event) => onQueryChange(event.target.value)} disabled={readOnly} /></label> : <p className="emoji-picker-query">{query ? `搜索：${query}` : "所有表情"}<span>在代码字符串中输入名称搜索</span></p>}
    <div className="emoji-picker-body">
      <div id={id} className="emoji-picker-viewport" ref={viewport} role="grid" aria-label="表情图片网格" aria-rowcount={layout.rows.length} aria-colcount={size.columns} aria-activedescendant={activeVisible ? `${id}-emoji-${activeIndex}` : undefined} tabIndex={focusMode === "panel" ? 0 : -1} onKeyDown={onKeyDown} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
        {layout.entries.length ? <div className="emoji-picker-spacer" style={{ height: layout.height }}>
          {visibleRows.map((row) => row.type === "group" ? <div className="emoji-picker-group" role="row" aria-rowindex={layout.rows.indexOf(row) + 1} key={row.key} style={{ top: row.top, height: row.height }}><div role="rowheader" aria-colspan={size.columns} title={row.group}>{emojiGroupLabel(row.group)}<span>{row.count}</span></div></div> : <div className="emoji-picker-row" role="row" aria-rowindex={layout.rows.indexOf(row) + 1} key={row.key} style={{ top: row.top, height: row.height, gridTemplateColumns: `repeat(${size.columns}, minmax(0, 1fr))` }}>
            {row.entries.map((entry, column) => <button id={`${id}-emoji-${row.first + column}`} type="button" role="gridcell" key={entry.name} tabIndex={-1} aria-colindex={column + 1} aria-label={entry.name} aria-selected={entry.name === value} data-active={entry.name === activeName || undefined} title={entry.name} disabled={readOnly} onPointerEnter={() => activate(entry.name, false)} onMouseDown={(event) => { event.preventDefault(); if (focusMode === "panel") viewport.current?.focus(); }} onClick={() => { activate(entry.name, false); if (!readOnly) onSelect(entry.name); }}><EmojiImage entry={entry} /></button>)}
          </div>)}
        </div> : <p className="emoji-picker-empty">没有匹配的表情。仍可使用当前输入的名称。</p>}
      </div>
      <aside className="emoji-picker-preview" aria-label="表情名称预览">{preview ? <EmojiPickerPreview entry={preview} selected={preview.name === value} /> : <p>悬停或用方向键浏览表情</p>}</aside>
    </div>
    <p className="emoji-picker-footer">{layout.entries.length} 个结果 · 所有分组连续滚动{focusMode === "editor" ? " · ↓ 浏览，Enter 选中，Esc 关闭" : " · 方向键浏览，Enter 选中"}</p>
  </section>;
});

function EmojiPickerPreview({ entry, selected }: { entry: EmojiCatalogEntry; selected: boolean }) {
  const { snapshot } = useEmojiImage(entry);
  const updateLabels: Record<string, string> = { checking: "正在检查更新", queued: "等待下载", downloading: "正在更新", updating: "正在更新", failed: "更新失败，保留可用图片", paused: "更新已暂停", current: "图片已更新", idle: "等待更新" };
  return <><div className="emoji-picker-preview-picture"><EmojiImage entry={entry} /></div><strong>{entry.name}</strong><span title={entry.group}>{emojiGroupLabel(entry.group)}</span>{selected ? <span className="emoji-picker-selected">已选择</span> : null}<small>{snapshot.stale ? "旧版图片" : snapshot.origin === "bundled" ? "内置图片" : snapshot.origin === "cache" ? "本地缓存" : snapshot.status === "loading" ? "正在读取图片" : snapshot.status === "error" ? "图片暂不可用" : "尚未缓存图片"}</small>{snapshot.updateStatus ? <small>{updateLabels[snapshot.updateStatus] ?? snapshot.updateStatus}</small> : null}</>;
}
