import { describe, expect, it, vi } from "vitest";
import { defaultEmojiImageProgress } from "../domain/emojiImages";
import { createMockStorage } from "../test/mockStorage";
import { EMOJI_IMAGE_PROGRESS_KEY, loadEmojiImageProgress, saveEmojiImageProgress } from "./emojiImageProgressStorage";

describe("emoji image progress storage", () => {
  it("defaults missing progress and accepts browser-less reads", async () => {
    expect(await loadEmojiImageProgress(createMockStorage())).toEqual(defaultEmojiImageProgress());
    expect(await loadEmojiImageProgress(null)).toEqual(defaultEmojiImageProgress());
  });

  it("persists pause, recovery, and cooldown state independently from AppState", async () => {
    const storage = createMockStorage({ linuxdoFriendsState: { preserved: true } });
    const progress = { ...defaultEmojiImageProgress(), phase: "paused" as const, total: 4, processed: 1, failed: 1, userPaused: true, pauseReason: "user" as const, pageRecoveryUsed: true, retryAt: "2026-09-30T00:00:00.000Z", rateLimitUntil: "2026-09-30T00:00:00.000Z", revision: 7, cacheEpoch: 3, bundled: 2366, lastRequestStartedAt: "2026-09-29T00:00:00.000Z", failures: [{ url: "https://linux.do/a.png", message: "failed" }] };
    await saveEmojiImageProgress(progress, storage);
    expect(await loadEmojiImageProgress(storage)).toMatchObject(progress);
    expect(storage.dump().linuxdoFriendsState).toEqual({ preserved: true });
    expect(storage.dump()).toHaveProperty(EMOJI_IMAGE_PROGRESS_KEY);
  });

  it("normalizes malformed saved progress and propagates write failures", async () => {
    const storage = createMockStorage({ [EMOJI_IMAGE_PROGRESS_KEY]: { schemaVersion: 99, phase: "downloading" } });
    expect(await loadEmojiImageProgress(storage)).toEqual(defaultEmojiImageProgress());
    vi.spyOn(storage, "set").mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(saveEmojiImageProgress(defaultEmojiImageProgress(), storage)).rejects.toThrow("storage unavailable");
  });
});
