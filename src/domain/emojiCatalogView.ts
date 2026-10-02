import { bundledEmojiEntries } from "./bundledEmoji";
import type { EmojiCatalogState } from "./emojiCatalog";

/** A bundled baseline is usable offline, but never counts as a successful online refresh. */
export function emojiCatalogWithBundledFallback(catalog: EmojiCatalogState): EmojiCatalogState {
  return catalog.lastSuccessAt || catalog.entries.length ? catalog : { ...catalog, entries: bundledEmojiEntries };
}
