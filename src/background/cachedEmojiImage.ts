import { MAX_EMOJI_IMAGE_BYTES } from "../api/emojiImages";
import type { EmojiImageRecord } from "../domain/emojiImages";
import type { CachedEmojiImageResponse } from "../storage/emojiImageReader";

interface CacheReader {
  get(entry: { name: string; url?: string }): Promise<EmojiImageRecord | undefined>;
  getEpoch(): Promise<number>;
}

export function assertCachedEmojiImageSender(sender: chrome.runtime.MessageSender): void {
  try {
    if (!chrome.runtime.id || sender.id !== chrome.runtime.id) throw new Error();
    const url = new URL(sender.url ?? sender.tab?.url ?? "");
    const extensionUrl = new URL(chrome.runtime.getURL(""));
    const isOwnPage = url.protocol === extensionUrl.protocol && url.host === extensionUrl.host;
    if (!url.username && !url.password && (url.origin === "https://linux.do" || isOwnPage)) return;
  } catch { /* Only this extension and linux.do content scripts may read its image cache. */ }
  throw new Error("表情图片缓存请求来源不正确。");
}

/** Read-only bridge: encoding never starts a download or takes the AppState write lock. */
export async function getCachedEmojiImage(entry: { name: string; url?: string }, store: CacheReader): Promise<CachedEmojiImageResponse> {
  const beforeEpoch = await store.getEpoch();
  const record = await store.get(entry);
  if (record && (!Number.isSafeInteger(record.byteLength) || record.byteLength <= 0 || record.byteLength > MAX_EMOJI_IMAGE_BYTES || record.blob.size !== record.byteLength)) {
    throw new Error("表情图片缓存文件大小无效。");
  }
  const base64 = record ? await blobToBase64(record.blob) : undefined;
  const cacheEpoch = await store.getEpoch();
  if (!record || beforeEpoch !== cacheEpoch) return { found: false, cacheEpoch };
  const { blob: _blob, ...info } = record;
  return { ...info, found: true, base64: base64!, cacheEpoch };
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}
