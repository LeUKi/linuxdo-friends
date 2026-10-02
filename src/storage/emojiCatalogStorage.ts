import { emptyEmojiCatalog, normalizeEmojiCatalog, type EmojiCatalogState } from "../domain/emojiCatalog";

export const EMOJI_CATALOG_STORAGE_KEY = "linuxdoFriendsEmojiCatalog";

export async function loadEmojiCatalog(): Promise<EmojiCatalogState> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return emptyEmojiCatalog();
  const stored = await chrome.storage.local.get(EMOJI_CATALOG_STORAGE_KEY);
  return normalizeEmojiCatalog(stored[EMOJI_CATALOG_STORAGE_KEY]);
}

export async function saveEmojiCatalog(state: EmojiCatalogState): Promise<void> {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    await chrome.storage.local.set({ [EMOJI_CATALOG_STORAGE_KEY]: state });
  }
}
