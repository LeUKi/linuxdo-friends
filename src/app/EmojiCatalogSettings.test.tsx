import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEmojiCatalog } from "./EmojiCatalogSettings";
import { EMOJI_CATALOG_STORAGE_KEY } from "../storage/emojiCatalogStorage";
import type { EmojiCatalogState } from "../domain/emojiCatalog";
const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../messages/client", () => ({ sendCommand: send }));
vi.mock("../domain/bundledEmoji", () => ({ bundledEmojiEntries: [{ name: "builtin", url: "https://linux.do/builtin.png?v=15", group: "emotion" }] }));
let root: Root;
let host: HTMLDivElement;
let listeners: Set<(changes: Record<string, chrome.storage.StorageChange>, area: string) => void>;
function state(name: string, lastError?: string): EmojiCatalogState { return { schemaVersion: 1, entries: [{ name, group: "custom" }], lastError }; }
function pending() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise((complete) => { resolve = complete; });
  return { promise, resolve };
}
function Probe() {
  const catalog = useEmojiCatalog();
  return <><span data-testid="names">{catalog.catalog.entries.map((entry) => entry.name).join(",")}</span><span data-testid="message">{catalog.message}</span><button disabled={catalog.busy} onClick={() => void catalog.refresh()}>更新</button></>;
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  listeners = new Set(); send.mockReset();
  vi.stubGlobal("chrome", { storage: { onChanged: { addListener: (listener: typeof listeners extends Set<infer T> ? T : never) => listeners.add(listener), removeListener: (listener: typeof listeners extends Set<infer T> ? T : never) => listeners.delete(listener) } } });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function emit(catalog: EmojiCatalogState) { await act(async () => { for (const listener of listeners) listener({ [EMOJI_CATALOG_STORAGE_KEY]: { newValue: catalog } }, "local"); }); }
const names = () => host.querySelector('[data-testid="names"]')?.textContent;

describe("emoji catalog response ordering", () => {
  it("shows the bundled baseline on the first offline opening", async () => {
    send.mockRejectedValue(new Error("offline"));
    await act(async () => root.render(<Probe />));
    expect(names()).toBe("builtin");
  });

  it("accepts an authoritative empty online directory", async () => {
    send.mockResolvedValue({ ok: true, data: { schemaVersion: 1, entries: [], lastSuccessAt: "2026-09-29T00:00:00Z" } });
    await act(async () => root.render(<Probe />));
    expect(names()).toBe("");
  });

  it("keeps a storage update when an older initial response arrives afterward", async () => {
    const initial = pending(); send.mockReturnValue(initial.promise);
    await act(async () => root.render(<Probe />));
    await emit(state("newest"));
    await act(async () => initial.resolve({ ok: true, data: state("old") }));
    expect(names()).toBe("newest");
  });

  it("does not overwrite newer storage with a late manual refresh or its stale error", async () => {
    const refreshing = pending();
    send.mockResolvedValueOnce({ ok: true, data: state("initial") }).mockReturnValueOnce(refreshing.promise);
    await act(async () => root.render(<Probe />));
    await act(async () => host.querySelector("button")!.click());
    await emit(state("newest"));
    await act(async () => refreshing.resolve({ ok: true, data: state("old", "stale failure") }));
    expect(names()).toBe("newest");
    expect(host.textContent).not.toContain("stale failure");
    expect(host.querySelector("button")?.disabled).toBe(false);
  });

  it("invalidates the pending initial load when manual refresh begins", async () => {
    const initial = pending(); const refreshing = pending();
    send.mockReturnValueOnce(initial.promise).mockReturnValueOnce(refreshing.promise);
    await act(async () => root.render(<Probe />));
    await act(async () => host.querySelector("button")!.click());
    await act(async () => initial.resolve({ ok: true, data: state("old") }));
    expect(names()).not.toBe("old");
    await act(async () => refreshing.resolve({ ok: true, data: state("refreshed") }));
    expect(names()).toBe("refreshed");
    expect(host.querySelector('[data-testid="message"]')?.textContent).toBe("表情目录已更新。");
    expect(host.querySelector("button")?.disabled).toBe(false);
  });

  it("shows manual feedback when its storage notification arrives before the matching response", async () => {
    const refreshing = pending();
    send.mockResolvedValueOnce({ ok: true, data: state("initial") }).mockReturnValueOnce(refreshing.promise);
    await act(async () => root.render(<Probe />));
    await act(async () => host.querySelector("button")!.click());
    const refreshed = state("refreshed");
    await emit(refreshed);
    await act(async () => refreshing.resolve({ ok: true, data: refreshed }));
    expect(names()).toBe("refreshed");
    expect(host.querySelector('[data-testid="message"]')?.textContent).toBe("表情目录已更新。");
    expect(host.querySelector("button")?.disabled).toBe(false);
  });

  it("clears an old manual error after a newer catalog arrives", async () => {
    send.mockResolvedValueOnce({ ok: true, data: state("initial") }).mockResolvedValueOnce({ ok: false, error: "old failure" });
    await act(async () => root.render(<Probe />));
    await act(async () => host.querySelector("button")!.click());
    expect(host.textContent).toContain("old failure");
    await emit(state("recovered"));
    expect(names()).toBe("recovered");
    expect(host.textContent).not.toContain("old failure");
  });
});
