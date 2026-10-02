import { EMOJI_CATALOG_STORAGE_KEY } from "./emojiCatalogStorage";
import { EMOJI_IMAGE_PROGRESS_KEY, loadEmojiImageProgress } from "./emojiImageProgressStorage";
import { normalizeEmojiImageProgress, type EmojiImageProgress } from "../domain/emojiImages";
import { sendCommand } from "../messages/client";
import { isContentScriptContext, type SessionStorageChangeListener } from "./sessionStorageAdapter";

export const EMOJI_RESOURCE_CHANGED_MESSAGE = "emojiResourcesChanged";
const emojiResourceKeys = [EMOJI_CATALOG_STORAGE_KEY, EMOJI_IMAGE_PROGRESS_KEY] as const;

export async function loadEmojiImageProgressForSurface(): Promise<EmojiImageProgress> {
  if (!isContentScriptContext()) return loadEmojiImageProgress();
  const response = await sendCommand<EmojiImageProgress>({ type: "getEmojiImageProgress" });
  if (!response.ok) throw new Error(response.error);
  return normalizeEmojiImageProgress(response.data);
}

/** Never forward general local storage: it includes private application and cloud state. */
export function selectEmojiResourceChanges(value: unknown): Record<string, chrome.storage.StorageChange> {
  const selected: Record<string, chrome.storage.StorageChange> = {};
  if (!isRecord(value)) return selected;
  for (const key of emojiResourceKeys) {
    if (!Object.hasOwn(value, key) || !isRecord(value[key])) continue;
    const change = value[key];
    const clean: chrome.storage.StorageChange = {};
    if (Object.hasOwn(change, "oldValue")) clean.oldValue = change.oldValue;
    if (Object.hasOwn(change, "newValue")) clean.newValue = change.newValue;
    if (Object.keys(clean).length) selected[key] = clean;
  }
  return selected;
}

/** Local storage stays trusted-only; content scripts receive just emoji directory/progress events. */
export function addEmojiResourceChangeListener(listener: SessionStorageChangeListener): () => void {
  if (typeof chrome === "undefined") return () => undefined;
  const deliver = (changes: unknown) => {
    const selected = selectEmojiResourceChanges(changes);
    if (Object.keys(selected).length) listener(selected, "local");
  };
  if (!isContentScriptContext()) {
    if (!chrome.storage?.onChanged) return () => undefined;
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local") deliver(changes);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener?.(onChanged);
  }
  if (!chrome.runtime?.onMessage) return () => undefined;
  const onMessage = (message: unknown, sender: chrome.runtime.MessageSender) => {
    if (!isRecord(message) || message.type !== EMOJI_RESOURCE_CHANGED_MESSAGE || !isBackgroundSender(sender)) return false;
    deliver(message.changes);
    return false;
  };
  chrome.runtime.onMessage.addListener(onMessage);
  return () => chrome.runtime.onMessage.removeListener?.(onMessage);
}

function isBackgroundSender(sender: chrome.runtime.MessageSender): boolean {
  if (!sender || !chrome.runtime.id || sender.id !== chrome.runtime.id || sender.tab) return false;
  // Service workers may omit their URL; background pages include the extension URL.
  if (sender.url === undefined) return true;
  try {
    const url = new URL(sender.url);
    const extensionUrl = new URL(chrome.runtime.getURL(""));
    return url.protocol === extensionUrl.protocol && url.host === extensionUrl.host;
  } catch { return false; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
