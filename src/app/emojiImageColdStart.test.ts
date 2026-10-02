import { afterEach, expect, it, vi } from "vitest";
import { acquireEmojiImage, refreshEmojiImageResources } from "./emojiImageResources";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../storage/emojiImageReader", () => ({ readEmojiImage: get }));
vi.mock("../domain/bundledEmoji", () => ({ getBundledEmojiByName: () => undefined, getBundledEmojiByUrl: () => undefined }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("drops an image when the first progress notice is a clear, even while initial progress loading is pending", async () => {
  vi.stubGlobal("chrome", { storage: { local: { get: () => new Promise(() => {}) }, onChanged: { addListener() {}, removeListener() {} } } });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:old");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  const entry = { name: "heart", url: "https://linux.do/images/emoji/heart.png?v=16" };
  get.mockResolvedValueOnce({ ...entry, blob: new Blob(["old"]), contentType: "image/png", byteLength: 3, names: [entry.name], cachedAt: "2026-09-30T00:00:00Z", cacheEpoch: 1 }).mockResolvedValue(undefined);
  const resource = acquireEmojiImage(entry, () => undefined);
  try {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(resource.getSnapshot().src).toBe("blob:old");
    refreshEmojiImageResources({ revision: 1, cacheEpoch: 2, clearedEpoch: 2, phase: "paused", pauseReason: "cleared" });
    expect(resource.getSnapshot().src).toBeUndefined();
    expect(revoke).toHaveBeenCalledWith("blob:old");
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(resource.getSnapshot().status).toBe("missing");
  } finally { resource.release(); }
});

it("invalidates cached files when the progress storage key is removed", async () => {
  let changed!: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
  vi.stubGlobal("chrome", { storage: { local: { get: () => new Promise(() => {}) }, onChanged: { addListener: (listener: typeof changed) => { changed = listener; }, removeListener() {} } } });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:deleted");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  const entry = { name: "custom", url: "https://linux.do/uploads/custom.png" };
  get.mockResolvedValueOnce({ ...entry, blob: new Blob(["old"]), contentType: "image/png", byteLength: 3, names: [entry.name], cachedAt: "2026-09-30T00:00:00Z", cacheEpoch: 2 }).mockResolvedValue(undefined);
  const resource = acquireEmojiImage(entry, () => undefined);
  try {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(resource.getSnapshot().src).toBe("blob:deleted");
    changed({ linuxdoFriendsEmojiImageProgress: { oldValue: { revision: 1, cacheEpoch: 2 } } }, "local");
    expect(resource.getSnapshot().src).toBeUndefined();
    expect(revoke).toHaveBeenCalledWith("blob:deleted");
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(resource.getSnapshot().status).toBe("missing");
  } finally { resource.release(); }
});
