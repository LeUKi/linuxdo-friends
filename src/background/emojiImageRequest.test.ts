// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmojiImageRequester } from "./emojiImageRequest";
import type { EmojiImageFetchResult } from "../api/emojiImages";
import type { ContentScriptEmojiImageCommand } from "../shared/types";

const url = "https://linux.do/images/emoji/heart.png?v=15";
const challenge: EmojiImageFetchResult = { ok: false, reason: "challenge", message: "CF" };
function setup(result: EmojiImageFetchResult = challenge) {
  const deps = {
    fetchImage: vi.fn(async () => result),
    candidateTabIds: vi.fn(async () => [7, 8]),
    sendMessage: vi.fn(async (_id: number, command: ContentScriptEmojiImageCommand): Promise<unknown> => ({
      ok: true, requestId: command.requestId, url, dataUrl: "data:image/png;base64,cG5n", contentType: "image/png", byteLength: 3
    }))
  };
  return { deps, request: createEmojiImageRequester(deps), signal: new AbortController() };
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("existing-page emoji image fallback", () => {
  it("waits for the shared request gate before using a page fallback", async () => {
    const h = setup();
    let allow!: (value: boolean) => void;
    const gate = vi.fn(() => new Promise<boolean>((resolve) => { allow = resolve; }));
    const pending = h.request(url, h.signal.signal, gate);
    await vi.waitFor(() => expect(gate).toHaveBeenCalledTimes(1));
    expect(h.deps.sendMessage).not.toHaveBeenCalled();
    allow(true);
    await pending;
    expect(h.deps.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("does not issue a fallback request when the shared gate is cancelled", async () => {
    const h = setup();
    expect(await h.request(url, h.signal.signal, async () => false)).toEqual(challenge);
    expect(h.deps.sendMessage).not.toHaveBeenCalled();
  });

  it("validates the returned file after a normal same-origin page request", async () => {
    const bitmap = { width: 1, height: 1, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap));
    const h = setup();
    const result = await h.request(url, h.signal.signal);
    expect(result).toMatchObject({ ok: true, contentType: "image/png", byteLength: 3 });
    expect(h.deps.sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ type: "linuxdoFriends.extractEmojiImage", url }));
    expect(bitmap.close).toHaveBeenCalled();
  });

  it.each(["https://linuxdo-uploads.s3.ldstatic.com/a.png", "https://linux.do/session", "https://linux.do/uploads/%2fprivate.png"])("never proxies unapproved page paths: %s", async (source) => {
    const h = setup();
    expect(await h.request(source, h.signal.signal)).toEqual(challenge);
    expect(h.deps.candidateTabIds).not.toHaveBeenCalled();
  });

  it.each(["rate_limited", "challenge"] as const)("respects Retry-After before page fallback: %s", async (reason) => {
    const h = setup({ ok: false, reason, message: "wait", retryAfterMs: 60000 });
    expect(await h.request(url, h.signal.signal)).toMatchObject({ retryAfterMs: 60000 });
    expect(h.deps.candidateTabIds).not.toHaveBeenCalled();
  });

  it("cancels a pending page message and returns without waiting for its payload", async () => {
    const h = setup();
    h.deps.sendMessage.mockImplementation(async (_id, command) => command.type === "linuxdoFriends.extractEmojiImage" ? new Promise(() => {}) : { ok: true });
    const pending = h.request(url, h.signal.signal);
    await vi.waitFor(() => expect(h.deps.sendMessage).toHaveBeenCalledTimes(1));
    h.signal.abort();
    expect(await pending).toEqual(challenge);
    expect(h.deps.sendMessage).toHaveBeenLastCalledWith(7, expect.objectContaining({ type: "linuxdoFriends.cancelEmojiImage" }));
  });

  it("rejects mismatched or oversized image payloads before decoding", async () => {
    const h = setup();
    h.deps.sendMessage.mockImplementation(async (_id, command) => ({ ok: true, requestId: command.requestId, url, dataUrl: "data:image/png;base64,cG5n", contentType: "image/png", byteLength: 10_000_000 }));
    expect(await h.request(url, h.signal.signal)).toMatchObject({ ok: false, reason: "invalid_response" });
  });

  it("tries another existing tab only when the first script is unavailable", async () => {
    const h = setup();
    h.deps.sendMessage.mockImplementation(async (id, command) => ({ ok: false, requestId: command.requestId, reason: id === 7 ? "unavailable" : "rate_limited", error: "wait", retryAfterMs: 12345 }));
    expect(await h.request(url, h.signal.signal)).toMatchObject({ ok: false, reason: "rate_limited", retryAfterMs: 12345 });
    expect(h.deps.sendMessage).toHaveBeenCalledTimes(2);
  });
});
