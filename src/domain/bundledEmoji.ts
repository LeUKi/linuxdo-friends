import manifest from "../data/bundledEmoji.json";
import type { EmojiCatalogEntry } from "./emojiCatalog";
import { normalizeEmojiImageDownloadUrl } from "./emojiImages";

export interface BundledEmojiEntry extends EmojiCatalogEntry {
  url: string;
  assetPath: string;
  sha256: string;
  byteLength: number;
}

const entries = manifest.entries as BundledEmojiEntry[];
const byUrl = new Map(entries.map((entry) => [entry.url, entry]));
const byName = new Map(entries.map((entry) => [entry.name, entry]));

export const bundledEmojiEntries: EmojiCatalogEntry[] = entries.map(({ name, url, group }) => ({ name, url, group }));

export function getBundledEmojiByUrl(url: string): BundledEmojiEntry | undefined {
  try { return byUrl.get(normalizeEmojiImageDownloadUrl(url)); }
  catch { return undefined; }
}

export function getBundledEmojiByName(name: string): BundledEmojiEntry | undefined {
  return byName.get(name);
}
