import type { EmojiCatalogEntry } from "../domain/emojiCatalog";
import { SettingsCard } from "../options/SettingsCard";
import type { AppState } from "../shared/types";
import { EmojiImageProgressView, useEmojiImageProgress } from "./EmojiImageProgress";
import { useEmojiCatalog } from "./emojiCatalogStore";
export { useEmojiCatalog } from "./emojiCatalogStore";

export function emojiEntriesForRules(state: AppState, catalog: EmojiCatalogEntry[]): EmojiCatalogEntry[] {
  const byName = new Map(catalog.map((entry) => [entry.name, entry]));
  const observed = new Set<string>();
  for (const summary of Object.values(state.activity)) {
    for (const item of summary.items) if (item.kind === "reaction" && item.reactionValue) observed.add(item.reactionValue);
  }
  for (const item of Object.values(state.laoFindsItems)) {
    if (item.activity.kind === "reaction" && item.activity.reactionValue) observed.add(item.activity.reactionValue);
  }
  return [
    ...[...observed].map((name) => byName.get(name) ?? { name, group: "已出现的表情" }),
    ...catalog.filter((entry) => !observed.has(entry.name))
  ];
}

export function EmojiCatalogSettings({ catalog, busy, message, refresh }: Pick<ReturnType<typeof useEmojiCatalog>, "catalog" | "busy" | "message" | "refresh">) {
  const images = useEmojiImageProgress();
  return (
    <SettingsCard title="表情资源" subtitle="内置表情可离线使用，新增和变更图片自动补齐。目录每 15 天静默更新。">
      <div className="settings-setting-row">
        <div>
          <strong>{catalog.entries.length} 个表情</strong>
          <span>{catalog.lastSuccessAt ? `上次更新：${new Date(catalog.lastSuccessAt).toLocaleString("zh-CN")}` : "正在使用内置目录，尚未在线更新。"}</span>
        </div>
        <button type="button" className="small-action" onClick={() => void refresh()} disabled={busy}>
          {busy ? "更新中…" : "立即更新"}
        </button>
      </div>
      <EmojiImageProgressView {...images} />
      {(message || catalog.lastError) ? <p role="status" className="dredge-rule-warning">{message ?? `${catalog.lastError} ${catalog.entries.length ? "已有缓存继续可用。" : "仍可手动填写表情名称。"}`}</p> : null}
    </SettingsCard>
  );
}
