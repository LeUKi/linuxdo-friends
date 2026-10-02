import { useCallback, useState, useSyncExternalStore } from "react";
import { defaultEmojiImageProgress, normalizeEmojiImageProgress, type EmojiImageProgress } from "../domain/emojiImages";
import { EMOJI_IMAGE_PROGRESS_KEY } from "../storage/emojiImageProgressStorage";
import { addEmojiResourceChangeListener, loadEmojiImageProgressForSurface } from "../storage/emojiResourceEvents";
import { sendCommand } from "../messages/client";
import { refreshEmojiImageResources } from "./emojiImageResources";

type ImageCommand = "startEmojiImageCache" | "retryEmojiImageCache" | "pauseEmojiImageCache" | "clearEmojiImageCache";
let snapshot = defaultEmojiImageProgress();
let generation = 0;
let version = 0;
const subscribers = new Set<() => void>();
let detachStorage: (() => void) | undefined;

function updateSnapshot(value: unknown) {
  snapshot = normalizeEmojiImageProgress(value);
  version += 1;
  refreshEmojiImageResources(snapshot, value === undefined);
  for (const listener of subscribers) listener();
}
function subscribe(listener: () => void) {
  subscribers.add(listener);
  if (subscribers.size === 1) {
    const startedAt = ++generation;
    const startVersion = version;
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes[EMOJI_IMAGE_PROGRESS_KEY]) updateSnapshot(changes[EMOJI_IMAGE_PROGRESS_KEY].newValue);
    };
    detachStorage = addEmojiResourceChangeListener(changed);
    void loadEmojiImageProgressForSurface().then((progress) => {
      if (generation === startedAt && version === startVersion) updateSnapshot(progress);
    }).catch(() => undefined);
  }
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size) { generation += 1; detachStorage?.(); detachStorage = undefined; }
  };
}

export function useEmojiImageProgress() {
  const progress = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const command = useCallback(async (type: ImageCommand) => {
    setBusy(true);
    setMessage(undefined);
    const startVersion = version;
    try {
      const response = await sendCommand<EmojiImageProgress>({ type });
      if (!response?.ok) { setMessage(response?.error ?? "图片缓存任务未响应。"); return; }
      const next = normalizeEmojiImageProgress(response.data);
      if (version === startVersion || next.cacheEpoch > snapshot.cacheEpoch || (next.cacheEpoch === snapshot.cacheEpoch && next.revision >= snapshot.revision)) updateSnapshot(next);
    } catch {
      setMessage("图片缓存操作失败，请稍后重试。");
    } finally { setBusy(false); }
  }, []);
  return { progress, busy, message, command };
}

const phaseText: Record<EmojiImageProgress["phase"], string> = {
  idle: "尚未缓存图片", catalog: "正在更新表情目录", scanning: "正在检查本地图片", downloading: "正在缓存图片",
  paused: "图片缓存已暂停", complete: "图片缓存完成", partial: "图片缓存部分完成", error: "图片缓存遇到错误"
};
function bytesText(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
export function EmojiImageProgressView({ progress, compact = false, busy = false, message, command }: {
  progress: EmojiImageProgress;
  compact?: boolean;
  busy?: boolean;
  message?: string;
  command?: (type: ImageCommand) => Promise<void>;
}) {
  const active = ["catalog", "scanning", "downloading"].includes(progress.phase);
  const unknownTotal = progress.phase === "catalog" || progress.phase === "scanning";
  const showBar = unknownTotal || progress.total > 0;
  const label = progress.phase === "complete" && progress.total === 0 && progress.bundled > 0 ? "内置图片已就绪" : progress.phase === "complete" && progress.failed > 0 ? phaseText.partial : phaseText[progress.phase];
  const pause = progress.pauseReason === "user" ? "已手动暂停" : progress.pauseReason === "cleared" ? "额外下载图片已清空，内置图片和表情名称目录仍保留" : progress.pauseReason === "challenge" ? "等待 linux.do 页面完成验证" : progress.pauseReason === "rate_limited" ? "站点限流，等待恢复" : progress.pauseReason === "storage" ? "本地存储暂不可用" : undefined;
  return <section className={`emoji-image-progress${compact ? " is-compact" : ""}`} aria-label="表情图片缓存进度">
    <div className="emoji-image-progress-heading"><strong>{label}</strong><span>{progress.total ? `额外图片 ${progress.processed} / ${progress.total}` : unknownTotal ? "准备中…" : progress.bundled ? "无需额外下载" : "可离线使用已缓存图片"}</span></div>
    {showBar ? <progress aria-label="图片缓存处理进度" max={Math.max(progress.total, 1)} value={unknownTotal ? undefined : Math.min(progress.processed, progress.total)} /> : null}
    <p className="emoji-image-progress-counts">内置 {progress.bundled} 个 · 随扩展提供</p>
    <p className="emoji-image-progress-counts">额外图片：可用 {progress.cached} · 复用 {progress.reused} · 新下载 {progress.downloaded} · 失败 {progress.failed} · 下载占用 {bytesText(progress.bytes)}</p>
    {pause ? <p className="dredge-expression-hint">{pause}</p> : null}
    {progress.retryAt ? <p className="dredge-expression-hint">下次尝试：{new Date(progress.retryAt).toLocaleString("zh-CN")}</p> : null}
    {(message || progress.lastError) ? <p role="status" className="dredge-rule-warning">{message ?? progress.lastError}</p> : null}
    {!compact && command ? <div className="dredge-expression-actions">
      {active ? <button type="button" className="small-action" disabled={busy} onClick={() => void command("pauseEmojiImageCache")}>暂停缓存</button> : <button type="button" className="small-action" disabled={busy} onClick={() => void command("startEmojiImageCache")}>{progress.phase === "paused" ? "继续缓存" : progress.phase === "complete" ? "检查图片缓存" : "缓存图片"}</button>}
      {progress.failed > 0 ? <button type="button" className="small-action" disabled={busy || active} onClick={() => void command("retryEmojiImageCache")}>重试失败图片</button> : null}
      <button type="button" className="small-action" disabled={busy} title="仅清除额外下载的图片，保留内置图片和表情名称目录" onClick={() => void command("clearEmojiImageCache")}>清空图片</button>
    </div> : null}
    {!compact && progress.failures.length ? <details><summary>{progress.failures.length} 条失败详情</summary><ul>{progress.failures.map((failure, index) => <li key={`${failure.url}:${index}`}>{failure.message}<br /><span>{failure.url}</span></li>)}</ul></details> : null}
  </section>;
}
