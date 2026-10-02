import { readEmojiImage } from "../storage/emojiImageReader";
import { getBundledEmojiByName, getBundledEmojiByUrl, type BundledEmojiEntry } from "../domain/bundledEmoji";
import { normalizeEmojiImageDownloadUrl, normalizeEmojiImageProgress, type EmojiImageProgress } from "../domain/emojiImages";
import { EMOJI_IMAGE_PROGRESS_KEY } from "../storage/emojiImageProgressStorage";
import { addEmojiResourceChangeListener, loadEmojiImageProgressForSurface } from "../storage/emojiResourceEvents";
import { sendCommand } from "../messages/client";

export interface EmojiImageEntry { name: string; url?: string }
export interface EmojiImageSnapshot {
  status: "loading" | "ready" | "missing" | "error";
  src?: string;
  loadedUrl?: string;
  origin?: "bundled" | "cache";
  stale: boolean;
  updateStatus?: string;
}
interface Resource {
  key: string;
  entry: EmojiImageEntry;
  listeners: Set<() => void>;
  refs: number;
  generation: number;
  pending: boolean;
  reloadAfter: boolean;
  snapshot: EmojiImageSnapshot;
  blobKey?: string;
  sourceKey?: string;
  rejected: Set<string>;
}
interface BlobResource { src: string; refs: number }
type ProgressNotice = Pick<EmojiImageProgress, "revision" | "cacheEpoch"> & Partial<EmojiImageProgress>;
const resources = new Map<string, Resource>();
const blobs = new Map<string, BlobResource>();
let currentProgress: ProgressNotice | undefined;
let detachProgress: (() => void) | undefined;
let subscriptionGeneration = 0;
let pendingPriority: string[] = [];
let priorityTimer: ReturnType<typeof setTimeout> | undefined;
let lastPriority = "";

function targetUrl(entry: EmojiImageEntry): string | undefined {
  if (!entry.url) return undefined;
  try { return normalizeEmojiImageDownloadUrl(entry.url); } catch { return undefined; }
}
export function emojiImageEntryKey(entry: EmojiImageEntry): string { return JSON.stringify([entry.name, targetUrl(entry) ?? entry.url ?? ""]); }

function enqueuePriority(entries: readonly EmojiImageEntry[], first: boolean) {
  const urls = entries.flatMap((entry) => { const url = targetUrl(entry); return url && !getBundledEmojiByUrl(url) ? [url] : []; });
  if (!urls.length) return;
  pendingPriority = [...new Set(first ? [...urls, ...pendingPriority] : [...pendingPriority, ...urls])].slice(0, 200);
  if (priorityTimer !== undefined) return;
  priorityTimer = setTimeout(() => {
    priorityTimer = undefined;
    const urls = pendingPriority;
    pendingPriority = [];
    const signature = JSON.stringify(urls);
    if (signature === lastPriority) return;
    lastPriority = signature;
    void sendCommand({ type: "prioritizeEmojiImages", urls }).catch(() => undefined);
  }, 250);
}
/** Only reorders the existing background queue; never resumes a paused job. */
export function prioritizeEmojiImages(entries: readonly EmojiImageEntry[]): void { enqueuePriority(entries, true); }

function attachProgressSubscription() {
  if (detachProgress) return;
  const generation = ++subscriptionGeneration;
  const previous = currentProgress;
  const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[EMOJI_IMAGE_PROGRESS_KEY]) {
      const value = changes[EMOJI_IMAGE_PROGRESS_KEY].newValue;
      refreshEmojiImageResources(normalizeEmojiImageProgress(value), value === undefined);
    }
  };
  detachProgress = addEmojiResourceChangeListener(changed);
  void loadEmojiImageProgressForSurface().then((progress) => {
    if (generation === subscriptionGeneration && currentProgress === previous) refreshEmojiImageResources(progress);
  }).catch(() => undefined);
}
function releaseBlob(resource: Resource) {
  if (!resource.blobKey) return;
  const blob = blobs.get(resource.blobKey);
  if (blob && --blob.refs === 0) {
    URL.revokeObjectURL(blob.src);
    blobs.delete(resource.blobKey);
  }
  resource.blobKey = undefined;
}
function updateStatus(resource: Resource, snapshot: EmojiImageSnapshot): string | undefined {
  if (snapshot.status === "ready" && !snapshot.stale) return undefined;
  const url = targetUrl(resource.entry);
  if (!url) return snapshot.stale ? "目录暂无最新图片地址" : undefined;
  const failure = currentProgress?.failures?.find((entry) => entry.url === url);
  if (failure) return `更新失败：${failure.message}`;
  if (currentProgress?.phase === "paused") return currentProgress.lastError ? `更新已暂停：${currentProgress.lastError}` : "更新已暂停";
  if (currentProgress?.phase === "error") return currentProgress.lastError ?? "更新失败";
  return snapshot.stale ? "旧版图片，等待更新" : "等待下载";
}
function publish(resource: Resource, value: EmojiImageSnapshot) {
  const snapshot = { ...value, updateStatus: updateStatus(resource, value) };
  const previous = resource.snapshot;
  if (previous.status === snapshot.status && previous.src === snapshot.src && previous.loadedUrl === snapshot.loadedUrl && previous.origin === snapshot.origin && previous.stale === snapshot.stale && previous.updateStatus === snapshot.updateStatus) return;
  resource.snapshot = snapshot;
  for (const listener of resource.listeners) listener();
}
function bundledSource(entry: BundledEmojiEntry): string {
  return typeof chrome !== "undefined" && chrome.runtime?.getURL ? chrome.runtime.getURL(entry.assetPath) : new URL(`/${entry.assetPath}`, location.href).href;
}
function useBundled(resource: Resource, entry: BundledEmojiEntry | undefined): boolean {
  if (!entry || resource.rejected.has(`bundled:${entry.assetPath}`)) return false;
  releaseBlob(resource);
  resource.sourceKey = `bundled:${entry.assetPath}`;
  const expected = targetUrl(resource.entry);
  publish(resource, { status: "ready", src: bundledSource(entry), loadedUrl: entry.url, origin: "bundled", stale: Boolean(expected && expected !== entry.url) });
  return true;
}
function reload(resource: Resource) {
  if (resource.pending) { resource.reloadAfter = true; return; }
  resource.pending = true;
  const generation = resource.generation;
  const current = () => resources.get(resource.key) === resource && generation === resource.generation;
  void Promise.resolve().then(async () => {
    if (!current()) return;
    const expected = targetUrl(resource.entry);
    if (expected && useBundled(resource, getBundledEmojiByUrl(expected))) return;
    // Same-name built-ins remain visible while the asynchronous cache lookup runs.
    const fallback = getBundledEmojiByName(resource.entry.name);
    if (!resource.snapshot.src) useBundled(resource, fallback);
    let record;
    try { record = await readEmojiImage(resource.entry); }
    catch {
      if (current() && !resource.snapshot.src && !useBundled(resource, fallback)) publish(resource, { status: "error", stale: false });
      return;
    }
    if (!current()) return;
    if (record?.cacheEpoch !== undefined && currentProgress && record.cacheEpoch < currentProgress.cacheEpoch) return;
    if (record) {
      const blobKey = JSON.stringify([record.url, record.cachedAt, record.byteLength]);
      if (!resource.rejected.has(`cache:${blobKey}`)) {
        if (resource.blobKey !== blobKey) {
          releaseBlob(resource);
          let blob = blobs.get(blobKey);
          if (!blob) { blob = { src: URL.createObjectURL(record.blob), refs: 0 }; blobs.set(blobKey, blob); }
          blob.refs += 1;
          resource.blobKey = blobKey;
        }
        resource.sourceKey = `cache:${blobKey}`;
        publish(resource, { status: "ready", src: blobs.get(blobKey)!.src, loadedUrl: record.url, origin: "cache", stale: Boolean(expected && expected !== record.url) });
        return;
      }
    }
    if (!useBundled(resource, fallback)) {
      releaseBlob(resource);
      resource.sourceKey = undefined;
      publish(resource, { status: resource.rejected.size ? "error" : "missing", stale: false });
    }
  }).catch(() => {
    if (!current()) return;
    if (!resource.snapshot.src) publish(resource, { status: "error", stale: false });
  }).finally(() => {
    resource.pending = false;
    if (resources.get(resource.key) === resource && (resource.reloadAfter || generation !== resource.generation)) {
      resource.reloadAfter = false;
      reload(resource);
    }
  });
}

export function acquireEmojiImage(entry: EmojiImageEntry, listener: () => void) {
  const key = emojiImageEntryKey(entry);
  let resource = resources.get(key);
  if (!resource) {
    resource = { key, entry: { ...entry }, listeners: new Set(), refs: 0, generation: 0, pending: false, reloadAfter: false, snapshot: { status: "loading", stale: false }, rejected: new Set() };
    resources.set(key, resource);
  }
  const current = resource;
  current.refs += 1;
  current.listeners.add(listener);
  attachProgressSubscription();
  if (current.refs === 1) { reload(current); enqueuePriority([entry], false); }
  let released = false;
  return {
    getSnapshot: () => current.snapshot,
    reportError(src?: string) {
      if (released || !src || current.snapshot.src !== src) return;
      if (current.sourceKey) current.rejected.add(current.sourceKey);
      releaseBlob(current);
      publish(current, { status: "error", stale: false });
      reload(current);
    },
    release() {
      if (released) return;
      released = true;
      current.listeners.delete(listener);
      if (--current.refs === 0) {
        current.generation += 1;
        resources.delete(key);
        releaseBlob(current);
      }
      if (!resources.size) {
        subscriptionGeneration += 1;
        detachProgress?.(); detachProgress = undefined;
        if (priorityTimer !== undefined) clearTimeout(priorityTimer);
        priorityTimer = undefined; pendingPriority = []; lastPriority = "";
      }
    }
  };
}

/** Shared notification bridge for React, standalone images, and DOM consumers. */
export function refreshEmojiImageResources(progress: ProgressNotice, removed = false) {
  const epochChanged = removed || currentProgress === undefined || currentProgress.cacheEpoch !== progress.cacheEpoch;
  if (!removed && currentProgress && (progress.cacheEpoch < currentProgress.cacheEpoch || (progress.cacheEpoch === currentProgress.cacheEpoch && progress.revision <= currentProgress.revision))) return;
  const filesCleared = removed || (progress.clearedEpoch ?? 0) > (currentProgress?.clearedEpoch ?? 0);
  currentProgress = progress;
  for (const resource of resources.values()) {
    if (epochChanged) {
      resource.generation += 1;
      for (const rejected of resource.rejected) if (rejected.startsWith("cache:")) resource.rejected.delete(rejected);
      if (filesCleared && resource.snapshot.origin !== "bundled") {
        releaseBlob(resource);
        if (!useBundled(resource, getBundledEmojiByName(resource.entry.name))) publish(resource, { status: "loading", stale: false });
      }
    }
    publish(resource, resource.snapshot);
    if (epochChanged || resource.snapshot.status !== "ready" || resource.snapshot.stale) reload(resource);
  }
  if (epochChanged) {
    lastPriority = "";
    enqueuePriority([...resources.values()].map((resource) => resource.entry), false);
  }
}
export function emojiImageStatusText(snapshot: EmojiImageSnapshot): string {
  if (snapshot.stale) return snapshot.updateStatus ?? "旧版图片";
  return snapshot.status === "loading" ? "读取中" : snapshot.status === "missing" ? "未缓存" : snapshot.status === "error" ? "不可用" : snapshot.origin === "bundled" ? "内置图片" : "本地图片";
}
export function createEmojiImageDom(entry: EmojiImageEntry, className = "") {
  const dom = document.createElement("span");
  dom.className = `emoji-local-image ${className}`.trim();
  let lease: ReturnType<typeof acquireEmojiImage> | undefined;
  const paint = () => {
    const snapshot = lease?.getSnapshot() ?? { status: "loading" as const, stale: false };
    dom.dataset.imageStatus = snapshot.status;
    dom.dataset.imageStale = String(snapshot.stale);
    dom.classList.toggle("is-stale", snapshot.stale);
    dom.setAttribute("aria-label", `${entry.name}：${emojiImageStatusText(snapshot)}`);
    dom.title = `${entry.name}：${emojiImageStatusText(snapshot)}`;
    if (snapshot.src) {
      const image = document.createElement("img"); image.src = snapshot.src; image.alt = entry.name;
      image.onerror = () => lease?.reportError(snapshot.src); dom.replaceChildren(image);
    } else {
      const placeholder = document.createElement("span"); placeholder.className = "emoji-local-placeholder";
      placeholder.textContent = emojiImageStatusText(snapshot); dom.replaceChildren(placeholder);
    }
  };
  lease = acquireEmojiImage(entry, paint); paint();
  return { dom, destroy: () => { lease?.release(); lease = undefined; } };
}
