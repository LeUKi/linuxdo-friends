import { defaultEmojiImageProgress, normalizeEmojiImageProgress, type EmojiImageProgress } from "../domain/emojiImages";

export const EMOJI_IMAGE_PROGRESS_KEY = "linuxdoFriendsEmojiImageProgress";

type ProgressStorage = {
  get(key: string): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
};

function defaultStorage(): ProgressStorage | null {
  return typeof chrome !== "undefined" && chrome.storage?.local ? chrome.storage.local : null;
}

export async function loadEmojiImageProgress(storage: ProgressStorage | null = defaultStorage()): Promise<EmojiImageProgress> {
  if (!storage) return defaultEmojiImageProgress();
  const result = await storage.get(EMOJI_IMAGE_PROGRESS_KEY);
  return normalizeEmojiImageProgress(result[EMOJI_IMAGE_PROGRESS_KEY]);
}

export async function saveEmojiImageProgress(progress: EmojiImageProgress, storage: ProgressStorage | null = defaultStorage()): Promise<void> {
  if (!storage) return;
  await storage.set({ [EMOJI_IMAGE_PROGRESS_KEY]: normalizeEmojiImageProgress(progress) });
}
