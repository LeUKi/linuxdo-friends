import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultAppState } from "../domain/defaultState";
import { addFriendFromProfile } from "../domain/friends";
import { APP_STATE_STORAGE_KEY } from "../storage/storage";
import { PAGE_SCRIPT_STATUS_STORAGE_KEY } from "../storage/pageScriptStatusStorage";
import { resetRuntimeObserversForTest, resetAppStateObserverForTest } from "../state/atoms";
import { resetAutoRefreshSessionObserverForTest } from "../state/autoRefreshAtoms";
import { resetTimedActivityRefreshSessionObserverForTest } from "../state/timedActivityRefreshAtoms";
import { resetUiSceneObserverForTest } from "../state/uiSceneAtoms";
import { OverlayProvider } from "./FloatingLayer";
import { FriendsApp } from "./FriendsApp";
import type { AppState, BackgroundCommand, PageScriptStatusSnapshot } from "../shared/types";

describe("FriendsApp avatar scheduling", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let storageListeners: Array<(changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void>;
  let sendMessage: ReturnType<typeof vi.fn>;
  let state: AppState;
  let pageStatus: PageScriptStatusSnapshot;

  beforeEach(() => {
    vi.unstubAllGlobals();
    resetRuntimeObserversForTest();
    resetAppStateObserverForTest();
    resetAutoRefreshSessionObserverForTest();
    resetTimedActivityRefreshSessionObserverForTest();
    resetUiSceneObserverForTest();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    storageListeners = [];
    state = addFriendFromProfile(defaultAppState, {
      username: "Neo",
      avatarUrl: "https://linux.do/user_avatar/linux.do/neo/48/1.png",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    pageStatus = { status: "missing", connectedCount: 0, staleCount: 0, heartbeats: [], updatedAt: "2026-06-28T00:00:00.000Z" };
    sendMessage = vi.fn(async (message: BackgroundCommand) => {
      if (message.type === "getState") return { ok: true, data: state };
      if (message.type === "getPageScriptStatus") return { ok: true, data: pageStatus };
      if (message.type === "getSiteDataProgress") return { ok: true, data: null };
      if (message.type === "getUpdateCheck") return { ok: true, data: { installedVersion: "1.0.0", latestReleaseUrl: "", status: "idle" } };
      if (message.type === "getCloudArchiveLocalState") return { ok: true, data: { binding: { bound: false }, archiveState: "unbound" } };
      if (message.type === "timedActivitySession") return { ok: true, data: { surfaceId: undefined, enabledAt: undefined, pendingDue: false, updatedAt: "2026-06-28T00:00:00.000Z" } };
      return { ok: true, data: state };
    });
    vi.stubGlobal("chrome", {
      runtime: { sendMessage, getManifest: vi.fn(() => ({ version: "1.0.0" })), onMessage: { addListener: vi.fn() } },
      storage: { session: memoryStorage(), onChanged: { addListener: vi.fn((listener) => storageListeners.push(listener)), removeListener: vi.fn() } }
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it("schedules avatar checks in the in-page panel and ignores cache-only state broadcasts", async () => {
    await render("in-page");
    expect(cacheAvatarMessages()).toEqual([{ type: "cacheAvatars", usernames: ["neo"] }]);

    const cachedState = {
      ...state,
      avatarCache: {
        neo: {
          username: "neo",
          sourceUrl: "https://linux.do/user_avatar/linux.do/neo/48/1.png",
          dataUrl: "data:image/png;base64,YWJj",
          contentType: "image/png",
          byteLength: 3,
          updatedAt: "2026-06-28T00:01:00.000Z"
        }
      }
    };
    await emitState(cachedState);
    expect(cacheAvatarMessages()).toHaveLength(1);
  });

  it("schedules again for a source change and for a page connection transition without duplicating usernames", async () => {
    await render("side-panel");
    expect(cacheAvatarMessages()).toEqual([{ type: "cacheAvatars", usernames: ["neo"] }]);

    await emitState({
      ...state,
      friendProfiles: {
        ...state.friendProfiles,
        neo: { ...state.friendProfiles.neo, avatarUrl: "https://linux.do/user_avatar/linux.do/neo/48/2.png?v=2" }
      },
      followedUsers: {
        neo: { username: "neo", name: "Neo", avatarUrl: "https://linux.do/user_avatar/linux.do/neo/48/2.png?v=2", source: "sync", followedAt: "2026-06-28T00:00:00.000Z", updatedAt: "2026-06-29T00:00:00.000Z" }
      }
    });
    expect(cacheAvatarMessages()).toEqual([
      { type: "cacheAvatars", usernames: ["neo"] },
      { type: "cacheAvatars", usernames: ["neo"] }
    ]);

    pageStatus = { ...pageStatus, status: "connected", connectedCount: 1, updatedAt: "2026-06-28T00:02:00.000Z" };
    await act(async () => {
      for (const listener of storageListeners) listener({ [PAGE_SCRIPT_STATUS_STORAGE_KEY]: { oldValue: undefined, newValue: pageStatus } }, "session");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(cacheAvatarMessages()).toEqual([
      { type: "cacheAvatars", usernames: ["neo"] },
      { type: "cacheAvatars", usernames: ["neo"] },
      { type: "cacheAvatars", usernames: ["neo"] }
    ]);
  });

  async function render(surface: React.ComponentProps<typeof FriendsApp>["surface"]) {
    await act(async () => {
      root.render(<OverlayProvider target={host}><FriendsApp surface={surface} /></OverlayProvider>);
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  async function emitState(nextState: AppState) {
    const previous = state;
    state = nextState;
    await act(async () => {
      for (const listener of storageListeners) listener({ [APP_STATE_STORAGE_KEY]: { oldValue: previous, newValue: nextState } }, "local");
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  function cacheAvatarMessages() {
    return sendMessage.mock.calls.map(([message]) => message).filter((message) => message.type === "cacheAvatars");
  }
});

function memoryStorage() {
  const store: Record<string, unknown> = {};
  return {
    async get(key: string | string[] | null) {
      if (key === null) return { ...store };
      if (Array.isArray(key)) return Object.fromEntries(key.map((item) => [item, store[item]]));
      return { [key]: store[key] };
    },
    async set(value: Record<string, unknown>) { Object.assign(store, value); },
    async remove(key: string | string[]) { for (const item of Array.isArray(key) ? key : [key]) delete store[item]; }
  };
}
