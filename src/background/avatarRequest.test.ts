// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAvatarRequester } from "./avatarRequest";
import type { ContentScriptCommand } from "../shared/types";

const target = { username: "Neil", avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png?v=2" };
const success = {
  ok: true,
  username: "neil",
  sourceUrl: target.avatarUrl,
  dataUrl: "data:image/png;base64,YWJj",
  contentType: "image/png",
  byteLength: 3
} as const;

function setup(response: unknown = success) {
  const deps = {
    candidateTabIds: vi.fn(async () => [1, 2]),
    sendMessage: vi.fn(async (_tabId: number, _command: ContentScriptCommand) => response),
    randomUUID: vi.fn(() => "avatar-request-1")
  };
  return { deps, request: createAvatarRequester(deps), controller: new AbortController() };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1, height: 1, close: vi.fn() })));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("avatar page requester", () => {
  it("accepts a verified legacy response without a request id", async () => {
    const h = setup();
    await expect(h.request(target, h.controller.signal)).resolves.toMatchObject({ ok: true, username: "neil", sourceUrl: target.avatarUrl });
    expect(h.deps.sendMessage).toHaveBeenCalledWith(1, expect.objectContaining({ type: "linuxdoFriends.extractAvatar", requestId: "avatar-request-1" }));
  });

  it("tries another tab only when the first one has no receiver", async () => {
    const h = setup();
    h.deps.sendMessage.mockRejectedValueOnce(new Error("Could not establish connection. Receiving end does not exist.")).mockResolvedValueOnce(success);
    await expect(h.request(target, h.controller.signal)).resolves.toMatchObject({ ok: true });
    expect(h.deps.sendMessage).toHaveBeenCalledTimes(2);
  });

  it("does not switch tabs for an explicit page failure", async () => {
    const h = setup({ ok: false, requestId: "avatar-request-1", reason: "rate_limited", error: "429", retryAfterMs: 60_000 });
    await expect(h.request(target, h.controller.signal)).resolves.toMatchObject({ ok: false, reason: "rate_limited", retryAfterMs: 60_000 });
    expect(h.deps.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("cancels and resolves when the page request exceeds the bridge timeout", async () => {
    const h = setup();
    h.deps.sendMessage.mockImplementation(async (_tabId: number, command: ContentScriptCommand) => command.type === "linuxdoFriends.extractAvatar" ? new Promise(() => undefined) : { ok: true });
    const pending = h.request(target, h.controller.signal);
    await vi.waitFor(() => expect(h.deps.sendMessage).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(35_000);
    await expect(pending).resolves.toMatchObject({ ok: false, reason: "timeout", error: expect.stringContaining("刷新 linux.do 页面") });
    expect(h.deps.sendMessage).toHaveBeenLastCalledWith(1, { type: "linuxdoFriends.cancelAvatarRequest", requestId: "avatar-request-1" });
  });

  it("keeps the same timeout around local validation after a page response", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(() => new Promise(() => undefined)));
    const h = setup(success);
    const pending = h.request(target, h.controller.signal);
    await vi.waitFor(() => expect(h.deps.sendMessage).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(35_000);
    await expect(pending).resolves.toMatchObject({ ok: false, reason: "timeout" });
    expect(h.deps.sendMessage).toHaveBeenLastCalledWith(1, { type: "linuxdoFriends.cancelAvatarRequest", requestId: "avatar-request-1" });
  });

  it("turns malformed page responses into invalid_response", async () => {
    const h = setup({ ok: false, error: "missing reason" });
    await expect(h.request(target, h.controller.signal)).resolves.toMatchObject({ ok: false, reason: "invalid_response" });
    expect(h.deps.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("rejects mismatched or undecodable page payloads before committing", async () => {
    const mismatch = setup({ ...success, sourceUrl: "https://linux.do/user_avatar/linux.do/neil/48/old.png" });
    await expect(mismatch.request(target, mismatch.controller.signal)).resolves.toMatchObject({ ok: false, reason: "invalid_response" });
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 0, height: 1, close: vi.fn() })));
    const badImage = setup(success);
    await expect(badImage.request(target, badImage.controller.signal)).resolves.toMatchObject({ ok: false, reason: "invalid_response" });
  });
});
