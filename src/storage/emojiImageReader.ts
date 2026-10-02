import { MAX_EMOJI_IMAGE_BYTES } from "../api/emojiImages";
import { normalizeEmojiImageDownloadUrl, type EmojiImageInfo, type EmojiImageRecord } from "../domain/emojiImages";
import { sendCommand } from "../messages/client";
import { emojiImageStore } from "./emojiImageStorage";
import { isContentScriptContext } from "./sessionStorageAdapter";

export type CachedEmojiImageResponse =
  | { found: false; cacheEpoch: number }
  | ({ found: true; base64: string; cacheEpoch: number } & EmojiImageInfo);

export type ReadEmojiImageRecord = EmojiImageRecord & { cacheEpoch?: number };

/** Content scripts have the site's IndexedDB origin, so cached files must come from the extension. */
export async function readEmojiImage(entry: { name: string; url?: string }): Promise<ReadEmojiImageRecord | undefined> {
  if (!isContentScriptContext()) return emojiImageStore.get(entry);
  const response = await sendCommand<CachedEmojiImageResponse>({ type: "getCachedEmojiImage", name: entry.name, ...(entry.url ? { url: entry.url } : {}) });
  if (!response.ok) throw new Error(response.error);
  const data = response.data;
  if (!data || !Number.isSafeInteger(data.cacheEpoch) || data.cacheEpoch < 0) throw invalidImageResponse();
  if (data.found === false) return undefined;
  if (data.found !== true || typeof data.url !== "string" || typeof data.base64 !== "string" ||
    !/^image\/(png|jpeg|gif|webp|avif)$/.test(data.contentType) ||
    !Number.isSafeInteger(data.byteLength) || data.byteLength <= 0 || data.byteLength > MAX_EMOJI_IMAGE_BYTES ||
    data.base64.length !== 4 * Math.ceil(data.byteLength / 3) ||
    typeof data.cachedAt !== "string" || !Number.isFinite(Date.parse(data.cachedAt)) ||
    !Array.isArray(data.names) || data.names.some((name) => typeof name !== "string" || !name.trim())) throw invalidImageResponse();
  let url: string;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    url = normalizeEmojiImageDownloadUrl(data.url);
    const binary = atob(data.base64);
    if (binary.length !== data.byteLength) throw invalidImageResponse();
    bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch { throw invalidImageResponse(); }
  return {
    url,
    blob: new Blob([bytes], { type: data.contentType }),
    contentType: data.contentType,
    byteLength: data.byteLength,
    cachedAt: data.cachedAt,
    names: data.names,
    cacheEpoch: data.cacheEpoch
  };
}

function invalidImageResponse(): Error {
  return new Error("表情图片缓存响应无效。");
}
