import type { EmojiCatalogEntry } from "../domain/emojiCatalog";

const groupLabels: Record<string, string> = {
  "smileys_&_emotion": "表情与情绪", "people_&_body": "人物与身体", "animals_&_nature": "动物与自然",
  "food_&_drink": "食物与饮料", "travel_&_places": "旅行与地点", activities: "活动", objects: "物品", symbols: "符号", flags: "旗帜"
};
export function emojiGroupLabel(group: string): string { return groupLabels[group] ?? group; }
export const EMOJI_ROW_HEIGHT = 44;
export const EMOJI_GROUP_HEIGHT = 30;
export const EMOJI_PICKER_HEIGHT = 320;
export type EmojiPickerRow =
  | { type: "group"; key: string; group: string; count: number; top: number; height: number }
  | { type: "images"; key: string; entries: EmojiCatalogEntry[]; first: number; top: number; height: number };
export interface EmojiPickerLayout {
  rows: EmojiPickerRow[];
  entries: EmojiCatalogEntry[];
  positions: Map<string, { index: number; row: number; column: number }>;
  height: number;
  columns: number;
}
export function buildEmojiPickerLayout(entries: readonly EmojiCatalogEntry[], query: string, columns: number): EmojiPickerLayout {
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, EmojiCatalogEntry[]>();
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.name)) continue;
    seen.add(entry.name);
    if (needle && !`${entry.name} ${entry.group} ${emojiGroupLabel(entry.group)}`.toLowerCase().includes(needle)) continue;
    const group = entry.group || "其他";
    const items = groups.get(group) ?? [];
    items.push(entry);
    groups.set(group, items);
  }
  const result: EmojiPickerLayout = { rows: [], entries: [], positions: new Map(), height: 0, columns: Math.max(1, columns) };
  for (const [group, items] of groups) {
    result.rows.push({ type: "group", key: `group:${group}`, group, count: items.length, top: result.height, height: EMOJI_GROUP_HEIGHT });
    result.height += EMOJI_GROUP_HEIGHT;
    for (let start = 0; start < items.length; start += result.columns) {
      const rowEntries = items.slice(start, start + result.columns);
      const first = result.entries.length;
      rowEntries.forEach((entry, column) => result.positions.set(entry.name, { index: first + column, row: result.rows.length, column }));
      result.rows.push({ type: "images", key: `${group}:${start}`, entries: rowEntries, first, top: result.height, height: EMOJI_ROW_HEIGHT });
      result.entries.push(...rowEntries);
      result.height += EMOJI_ROW_HEIGHT;
    }
  }
  return result;
}
export function emojiPickerVisibleRows(layout: EmojiPickerLayout, scrollTop: number, height: number): EmojiPickerRow[] {
  const from = Math.max(0, scrollTop - EMOJI_ROW_HEIGHT * 2);
  const to = scrollTop + height + EMOJI_ROW_HEIGHT * 2;
  return layout.rows.filter((row) => row.top + row.height > from && row.top < to);
}
export type EmojiPickerDirection = "left" | "right" | "up" | "down" | "home" | "end" | "first" | "last" | "pageUp" | "pageDown";
export function moveEmojiPicker(layout: EmojiPickerLayout, name: string | undefined, direction: EmojiPickerDirection, viewportHeight: number): string | undefined {
  if (!layout.entries.length) return undefined;
  const current = name ? layout.positions.get(name) : undefined;
  if (!current) return layout.entries[0].name;
  let index = current.index;
  if (direction === "first") index = 0;
  else if (direction === "last") index = layout.entries.length - 1;
  else if (direction === "left" || direction === "right") index += direction === "left" ? -1 : 1;
  else {
    const row = layout.rows[current.row];
    if (row.type !== "images") return name;
    if (direction === "home") index = row.first;
    else if (direction === "end") index = row.first + row.entries.length - 1;
    else {
      const imageRows = layout.rows.filter((item): item is Extract<EmojiPickerRow, { type: "images" }> => item.type === "images");
      const at = imageRows.indexOf(row);
      const step = direction === "pageUp" || direction === "pageDown" ? Math.max(1, Math.floor(viewportHeight / EMOJI_ROW_HEIGHT) - 1) : 1;
      const to = Math.min(imageRows.length - 1, Math.max(0, at + ((direction === "up" || direction === "pageUp") ? -step : step)));
      const target = imageRows[to];
      index = target.first + Math.min(current.column, target.entries.length - 1);
    }
  }
  return layout.entries[Math.max(0, Math.min(layout.entries.length - 1, index))].name;
}
