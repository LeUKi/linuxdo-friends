import { useSyncExternalStore } from "react";
import { emptyEmojiCatalog, normalizeEmojiCatalog, type EmojiCatalogEntry, type EmojiCatalogState } from "../domain/emojiCatalog";
import { bundledEmojiEntries } from "../domain/bundledEmoji";
import { emojiCatalogWithBundledFallback } from "../domain/emojiCatalogView";
import { sendCommand } from "../messages/client";
import { EMOJI_CATALOG_STORAGE_KEY } from "../storage/emojiCatalogStorage";
import { addEmojiResourceChangeListener } from "../storage/emojiResourceEvents";

function directory(catalog: EmojiCatalogState) {
  const entriesByName = new Map(bundledEmojiEntries.map((entry) => [entry.name, entry]));
  for (const entry of catalog.entries) entriesByName.set(entry.name, entry);
  return { catalog, entriesByName: entriesByName as ReadonlyMap<string, EmojiCatalogEntry> };
}
function initialSnapshot() {
  return { ...directory(emojiCatalogWithBundledFallback(emptyEmojiCatalog())), busy: false, message: undefined as string | undefined };
}

let snapshot = initialSnapshot();
let version = 0;
let generation = 0;
let refreshRequest = 0;
const subscribers = new Set<() => void>();
let detach: (() => void) | undefined;

function publish(next: typeof snapshot) {
  snapshot = next;
  for (const listener of subscribers) listener();
}
function subscribe(listener: () => void) {
  subscribers.add(listener);
  if (subscribers.size === 1) {
    const startedAt = ++generation;
    const requestedVersion = version;
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "local" || !changes[EMOJI_CATALOG_STORAGE_KEY]) return;
      version += 1;
      const catalog = emojiCatalogWithBundledFallback(normalizeEmojiCatalog(changes[EMOJI_CATALOG_STORAGE_KEY].newValue));
      publish({ ...snapshot, ...directory(catalog), message: undefined });
    };
    detach = addEmojiResourceChangeListener(changed);
    void sendCommand<EmojiCatalogState>({ type: "getEmojiCatalog" }).then((response) => {
      if (response?.ok && generation === startedAt && version === requestedVersion) {
        publish({ ...snapshot, ...directory(emojiCatalogWithBundledFallback(normalizeEmojiCatalog(response.data))) });
      }
    }).catch(() => undefined);
  }
  return () => {
    subscribers.delete(listener);
    if (subscribers.size) return;
    generation += 1;
    version += 1;
    refreshRequest += 1;
    detach?.();
    detach = undefined;
    snapshot = initialSnapshot();
  };
}

async function refresh() {
  const request = ++refreshRequest;
  const requestedVersion = ++version;
  publish({ ...snapshot, busy: true, message: undefined });
  try {
    const response = await sendCommand<EmojiCatalogState>({ type: "refreshEmojiCatalog", force: true });
    if (request !== refreshRequest) return;
    if (response.ok) {
      const catalog = emojiCatalogWithBundledFallback(normalizeEmojiCatalog(response.data));
      // The background normally publishes storage before replying to the command.
      // Only that same result may provide feedback after a newer storage event.
      if (requestedVersion !== version && JSON.stringify(catalog) !== JSON.stringify(snapshot.catalog)) return;
      publish({ ...snapshot, ...directory(catalog), message: catalog.lastError ?? "表情目录已更新。" });
    } else if (requestedVersion === version) publish({ ...snapshot, message: response.error });
  } catch {
    if (requestedVersion === version) publish({ ...snapshot, message: "表情目录更新失败，继续使用已有缓存。" });
  } finally {
    if (request === refreshRequest) publish({ ...snapshot, busy: false });
  }
}

const getSnapshot = () => snapshot;

/** One directory read and storage subscription per mounted extension surface. */
export function useEmojiCatalog() {
  return { ...useSyncExternalStore(subscribe, getSnapshot, getSnapshot), refresh };
}
