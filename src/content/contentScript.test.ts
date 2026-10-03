import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractBoosts, extractReactions, extractUserActions, normalizeFriendActivity } from "../domain/activity";
import { extractFriendProfile } from "../api/profileParser";
import { defaultAppState } from "../domain/defaultState";
import { addFriendFromProfile, updateFriend } from "../domain/friends";
import type { ContentScriptHeartbeatMessage } from "../shared/types";

vi.mock("../app/FriendNoteEditor", async () => {
  const React = await import("react");
  return {
    FriendNoteEditButton({
      ariaLabel,
      className,
      disabled,
      note,
      onClick,
      showNoteTooltip,
      title,
      tooltipPortalTarget,
      username
    }: {
      ariaLabel?: string;
      className?: string;
      disabled: boolean;
      note: string;
      onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
      showNoteTooltip?: boolean;
      title?: string;
      tooltipPortalTarget?: Element | DocumentFragment;
      username: string;
    }) {
      const hasNote = Boolean(note.trim());
      return React.createElement(
        "button",
        {
          "aria-label": ariaLabel ?? `编辑 @${username} 的备注`,
          className: `${className ?? "candidate-note-edit"} ${hasNote ? "has-note" : "is-empty"}`,
          "data-note": note,
          "data-show-note-tooltip": String(Boolean(showNoteTooltip)),
          "data-tooltip-portal": tooltipPortalTarget ? "provided" : "default",
          disabled,
          onClick,
          title: hasNote && showNoteTooltip ? undefined : title
        },
        React.createElement("svg", { "aria-hidden": true })
      );
    },
    FriendNotePreview({
      note,
      surface,
      className,
      tooltipPortalTarget
    }: {
      note: string;
      surface: string;
      className?: string;
      tooltipPortalTarget?: Element | DocumentFragment;
    }) {
      return React.createElement(
        "span",
        {
          className: className ? `mock-note-preview ${className}` : "mock-note-preview",
          "data-surface": surface,
          "data-tooltip-portal": tooltipPortalTarget ? "provided" : "default"
        },
        note
      );
    },
    FriendNoteDialog({
      username,
      initialNote,
      onClose,
      onSave
    }: {
      username: string;
      initialNote: string;
      onClose: () => void;
      onSave: (note: string) => Promise<{ ok: true } | { ok: false; error: string }>;
    }) {
      const inputRef = React.useRef<HTMLTextAreaElement>(null);
      const [error, setError] = React.useState("");
      return React.createElement(
        "form",
        {
          "data-testid": "friend-note-dialog",
          "data-username": username,
          onSubmit: async (event: React.FormEvent) => {
            event.preventDefault();
            const response = await onSave(inputRef.current?.value ?? "");
            if (!response.ok) setError(response.error);
          }
        },
        React.createElement("textarea", {
          ref: inputRef,
          defaultValue: initialNote
        }),
        error ? React.createElement("p", { role: "alert" }, error) : null,
        React.createElement("button", { type: "submit" }, "保存"),
        React.createElement("button", { type: "button", onClick: onClose }, "取消")
      );
    }
  };
});

const nativePushState = window.history.pushState;
const nativeReplaceState = window.history.replaceState;

describe("content script friend markers", () => {
  beforeEach(async () => {
    const previousModule = await import("./contentScript").catch(() => null);
    previousModule?.resetContentScriptForTest?.();
    vi.useRealTimers();
    vi.resetModules();
    vi.unstubAllGlobals();
    window.history.pushState = nativePushState;
    window.history.replaceState = nativeReplaceState;
    document.head.innerHTML = "";
    document.documentElement.removeAttribute("class");
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-color-scheme");
    document.documentElement.removeAttribute("data-color-mode");
    document.documentElement.removeAttribute("data-scheme");
    document.documentElement.removeAttribute("data-linuxdo-friends-theme");
    document.body.innerHTML = "";
    document.body.removeAttribute("class");
    document.body.removeAttribute("style");
    document.body.removeAttribute("data-theme");
    document.body.removeAttribute("data-color-scheme");
    document.body.removeAttribute("data-color-mode");
    document.body.removeAttribute("data-scheme");
  });

  it("marks only known friends and remains idempotent", async () => {
    const state = addFriendFromProfile(defaultAppState, {
      username: "Neil",
      name: "Neo",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    document.body.innerHTML = `
      <a href="/u/neil"><img class="avatar" src="/user_avatar/linux.do/neil/48/1.png" alt="">Neo</a>
      <a href="/u/neil" class="username">@neil</a>
      <a href="/u/neil/summary" class="user-navigation-tab">总结</a>
      <a href="/u/neil"><img class="avatar" src="/user_avatar/linux.do/neil/48/1.png" alt="">neil</a>
      <a href="/u/other">Other</a>
    `;

    const { markFriends } = await import("./contentScript");
    markFriends(state);
    markFriends(state);

    const friendLink = document.querySelector<HTMLAnchorElement>('a[href="/u/neil"]');
    expect(document.querySelectorAll(".linuxdo-friends-marker")).toHaveLength(0);
    expect(friendLink?.classList.contains("linuxdo-friends-friend-link")).toBe(false);
    expect(friendLink?.querySelector("img")?.classList.contains("linuxdo-friends-friend-avatar")).toBe(true);
    expect(friendLink?.querySelector(".linuxdo-friends-name-mark")?.textContent).toBe("Neo");
    expect(friendLink?.textContent).toBe("Neo");
    expect(document.querySelector('a.username')?.querySelector(".linuxdo-friends-name-mark")).toBeNull();
    expect(document.querySelector('a[href="/u/neil/summary"]')?.querySelector(".linuxdo-friends-name-mark")).toBeNull();
    const plainUsernameLink = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href="/u/neil"]')).find(
      (link) => link.textContent?.trim() === "neil"
    );
    expect(plainUsernameLink?.querySelector(".linuxdo-friends-name-mark")).toBeNull();
    expect(document.querySelector('a[href="/u/other"]')?.textContent).toBe("Other");
    const pageStyle = document.getElementById("linuxdo-friends-page-style")?.textContent ?? "";
    expect(pageStyle).toContain("linuxdo-friends-friend-avatar");
    expect(pageStyle).toContain("linuxdo-friends-name-mark");
    expect(pageStyle).not.toContain("outline:");
    expect(pageStyle).toContain("0 0 52px color-mix(in srgb, var(--linuxdo-friends-accent) 20%, transparent)");
    expect(pageStyle).toContain("0 0 68px color-mix(in srgb, var(--linuxdo-friends-accent) 28%, transparent)");
    expect(pageStyle).toContain("animation: linuxdo-friends-avatar-breathe");
    expect(pageStyle).toContain("@media (prefers-reduced-motion: reduce)");
    expect(pageStyle).toContain("height: 34%");
    expect(pageStyle).toContain("padding-inline: 1ch");
    expect(pageStyle).toContain("top: 56%");
    expect(pageStyle.match(/\.linuxdo-friends-name-mark \{[^}]+}/)?.[0]).not.toContain("color:");
  });

  it("shows an independent read-only note after each topic post display name", async () => {
    const state = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "Neil",
        name: "Neo",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "neil",
      { note: "NAS 同好" }
    );
    window.history.replaceState({}, "", "/t/storage-talk/42");
    document.body.innerHTML = `${topicPostFixture("post_1", "neil", "Neo")}${topicPostFixture("post_2", "neil", "Neo")}`;

    const { markFriends } = await import("./contentScript");
    markFriends(state);

    await vi.waitFor(() => expect(postFriendNoteTexts()).toEqual(["NAS 同好", "NAS 同好"]));
    const hosts = Array.from(document.querySelectorAll<HTMLElement>(".linuxdo-friends-post-note"));
    for (const host of hosts) {
      expect(host.parentElement?.classList.contains("full-name")).toBe(true);
      expect(host.previousElementSibling?.matches('a[data-user-card="neil"]')).toBe(true);
      expect(postFriendNotePreview(host)?.textContent).toBe("NAS 同好");
      expect(postFriendNotePreview(host)?.dataset.surface).toBe("post");
      expect(postFriendNotePreview(host)?.dataset.tooltipPortal).toBe("provided");
      expect(host.shadowRoot?.querySelector("button")).toBeNull();
    }
  });

  it("limits topic notes to non-empty friend display names in post metadata", async () => {
    const friendState = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "Neil",
        name: "Neo",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "neil",
      { note: "只在楼层名称后显示" }
    );
    const whitespaceState = updateFriend(friendState, "neil", { note: " \n " });
    const namelessFriendState = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "Neil",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "neil",
      { note: "无需存档名称" }
    );
    window.history.replaceState({}, "", "/t/storage-talk/42");
    document.body.innerHTML = `
      ${topicPostFixture("post_1", "neil", "Neo")}
      ${topicPostFixture("post_2", "other", "Other")}
      <article class="topic-post" id="post_3">
        <div class="topic-meta-data">
          <div class="names trigger-user-card"><span class="username"><a href="/u/neil" data-user-card="neil">neil</a></span></div>
        </div>
        <div class="cooked">
          <a href="/u/neil" data-user-card="neil">Neo</a>
          <aside class="quote"><a href="/u/neil" data-user-card="neil">Neo</a></aside>
          <a class="mention" href="/u/neil">@neil</a>
        </div>
      </article>
      <aside class="user-card">
        <div class="topic-meta-data"><div class="names trigger-user-card"><span class="full-name"><a href="/u/neil" data-user-card="neil">Neo</a></span></div></div>
      </aside>
    `;

    const { markFriends } = await import("./contentScript");
    markFriends(friendState);
    await vi.waitFor(() => expect(document.querySelectorAll(".linuxdo-friends-post-note")).toHaveLength(1));

    markFriends(namelessFriendState);
    await vi.waitFor(() => expect(postFriendNoteTexts()).toEqual(["无需存档名称"]));

    markFriends(whitespaceState);
    await vi.waitFor(() => expect(document.querySelectorAll(".linuxdo-friends-post-note")).toHaveLength(0));

    window.history.replaceState({}, "", "/latest");
    markFriends(friendState);
    expect(document.querySelectorAll(".linuxdo-friends-post-note")).toHaveLength(0);
  });

  it("reconciles topic notes across stream virtualization, DOM rebuilds, routes, and state changes", async () => {
    let state = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "Neil",
        name: "Neo",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "neil",
      { note: "初始备注" }
    );
    const storageListeners: Array<(changes: Record<string, unknown>, areaName: string) => void> = [];
    window.history.replaceState({}, "", "/t/storage-talk/42");
    document.body.innerHTML = `<section id="post-stream">${topicPostFixture("post_1", "neil", "Neo")}</section>`;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async (message: unknown) => {
          if (isHeartbeatMessage(message)) return { ok: true };
          return { ok: true, data: state };
        }),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn((listener) => storageListeners.push(listener))
        }
      }
    });

    await import("./contentScript");
    await vi.waitFor(() => expect(postFriendNoteTexts()).toEqual(["初始备注"]));

    document.getElementById("post-stream")?.insertAdjacentHTML("beforeend", topicPostFixture("post_2", "neil", "Neo"));
    await vi.waitFor(() => expect(postFriendNoteTexts()).toEqual(["初始备注", "初始备注"]));

    const detachedHost = document.querySelector<HTMLElement>("#post_1 .linuxdo-friends-post-note");
    document.getElementById("post_1")?.remove();
    await vi.waitFor(() => expect(detachedHost?.shadowRoot?.querySelector(".mock-note-preview")).toBeNull());
    expect(document.querySelectorAll(".linuxdo-friends-post-note")).toHaveLength(1);

    const rebuiltHost = document.querySelector<HTMLElement>("#post_2 .linuxdo-friends-post-note");
    document.querySelector("#post_2 .topic-meta-data")?.replaceWith(topicPostMetaFixture("neil", "Neo"));
    await vi.waitFor(() => {
      const replacementHost = document.querySelector("#post_2 .linuxdo-friends-post-note");
      expect(replacementHost).not.toBeNull();
      expect(replacementHost).not.toBe(rebuiltHost);
      expect(rebuiltHost?.shadowRoot?.querySelector(".mock-note-preview")).toBeNull();
    });

    state = updateFriend(state, "neil", { note: "更新后的备注" });
    storageListeners.forEach((listener) => listener({}, "local"));
    await vi.waitFor(() => expect(postFriendNoteTexts()).toEqual(["更新后的备注"]));

    window.history.pushState({}, "", "/latest");
    await vi.waitFor(() => expect(document.querySelectorAll(".linuxdo-friends-post-note")).toHaveLength(0));
    window.history.pushState({}, "", "/t/storage-talk/42");
    await vi.waitFor(() => expect(postFriendNoteTexts()).toEqual(["更新后的备注"]));

    state = defaultAppState;
    storageListeners.forEach((listener) => listener({}, "local"));
    await vi.waitFor(() => expect(document.querySelectorAll(".linuxdo-friends-post-note")).toHaveLength(0));
  });

  it("reconciles a topic rebuild in the same turn as marking without repeating its own mutations", async () => {
    vi.useFakeTimers();
    const state = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "Neil",
        name: "Neo",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "neil",
      { note: "及时更新备注" }
    );
    window.history.replaceState({}, "", "/t/storage-talk/42");
    document.body.innerHTML = `${topicPostFixture("post_1", "neil", "Neo")}
      <aside class="user-card" data-username="neil">
        <div class="names"><a class="name" href="/u/neil">Neo</a></div>
        <ul class="usercard-controls"><li><button class="btn">关注</button></li></ul>
      </aside>`;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async (message: unknown) => isHeartbeatMessage(message) ? { ok: true } : { ok: true, data: state }),
        onMessage: { addListener: vi.fn() }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: { addListener: vi.fn() }
      }
    });
    try {
      const { markFriends } = await import("./contentScript");
      await vi.advanceTimersByTimeAsync(250);

      markFriends(state);
      const detachedHost = document.querySelector<HTMLElement>("#post_1 .linuxdo-friends-post-note");
      document.querySelector("#post_1 .topic-meta-data")?.replaceWith(topicPostMetaFixture("neil", "Neo"));
      // Deliver the external rebuild before any zero-delay suppression timer.
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(250);

      const replacementHost = document.querySelector("#post_1 .linuxdo-friends-post-note");
      expect(replacementHost).not.toBeNull();
      expect(replacementHost).not.toBe(detachedHost);
      expect(detachedHost?.shadowRoot?.querySelector(".mock-note-preview")).toBeNull();

      const marker = document.querySelector("#post_1 .linuxdo-friends-name-mark");
      const actionIcon = document.querySelector(".user-card .linuxdo-friends-profile-action > span");
      expect(marker).not.toBeNull();
      expect(actionIcon).not.toBeNull();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(document.querySelector("#post_1 .linuxdo-friends-name-mark")).toBe(marker);
      expect(document.querySelector(".user-card .linuxdo-friends-profile-action > span")).toBe(actionIcon);
      expect(document.querySelector("#post_1 .linuxdo-friends-post-note")).toBe(replacementHost);
    } finally {
      vi.useRealTimers();
    }
  });

  it("detects explicit page theme signals before rendered background fallback", async () => {
    document.documentElement.dataset.theme = "dark";
    document.body.style.backgroundColor = "rgb(255, 255, 255)";

    const { detectPageTheme } = await import("./contentScript");

    expect(detectPageTheme()).toBe("dark");
  });

  it("falls back to rendered background readability when no page theme signal exists", async () => {
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.style.backgroundColor = "transparent";
    document.body.style.backgroundColor = "rgb(250, 250, 250)";

    const { detectPageTheme } = await import("./contentScript");

    expect(detectPageTheme()).toBe("light");
  });

  it("coalesces theme sync when a Discourse theme target appears after startup", async () => {
    vi.useFakeTimers();
    document.body.style.backgroundColor = "rgb(250, 250, 250)";
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    expect(document.documentElement.dataset.linuxdoFriendsTheme).toBe("light");

    document.body.insertAdjacentHTML("beforeend", '<main id="discourse-root" data-theme="light"></main>');
    document.getElementById("discourse-root")?.setAttribute("data-theme", "dark");
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);

    expect(document.documentElement.dataset.linuxdoFriendsTheme).toBe("dark");
    vi.useRealTimers();
  });

  it("syncs page theme when Discourse toggles light and dark stylesheet media", async () => {
    vi.useFakeTimers();
    document.head.insertAdjacentHTML(
      "beforeend",
      '<link class="light-scheme" rel="stylesheet" media="all"><link class="dark-scheme" rel="stylesheet" media="none">'
    );
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    vi.stubGlobal("getComputedStyle", ((element: Element) => {
      const style = originalGetComputedStyle(element);
      if (element !== document.documentElement) return style;
      return new Proxy(style, {
        get(target, prop, receiver) {
          if (prop === "getPropertyValue") {
            return (name: string) => {
              if (name === "--scheme-type") {
                return document.querySelector<HTMLLinkElement>("link.dark-scheme")?.media === "all" ? "dark" : "light";
              }
              return target.getPropertyValue(name);
            };
          }
          return Reflect.get(target, prop, receiver);
        }
      });
    }) as typeof window.getComputedStyle);
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    expect(document.documentElement.dataset.linuxdoFriendsTheme).toBe("light");

    const lightLink = document.querySelector<HTMLLinkElement>("link.light-scheme");
    const darkLink = document.querySelector<HTMLLinkElement>("link.dark-scheme");
    lightLink?.setAttribute("media", "none");
    darkLink?.setAttribute("media", "all");
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);

    expect(document.documentElement.dataset.linuxdoFriendsTheme).toBe("dark");
    vi.useRealTimers();
  });

  it("does not rescan page theme for ordinary subtree attribute mutations", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="ordinary-node"></div>';
    document.body.style.backgroundColor = "rgb(250, 250, 250)";
    const getComputedStyleSpy = vi.fn(window.getComputedStyle.bind(window));
    vi.stubGlobal("getComputedStyle", getComputedStyleSpy);
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { syncPageTheme } = await import("./contentScript");
    await flushContentScriptAsyncWork();
    syncPageTheme();
    await vi.waitFor(() => expect(getComputedStyleSpy).toHaveBeenCalled());
    getComputedStyleSpy.mockClear();
    document.getElementById("ordinary-node")?.setAttribute("class", "dark");
    const themeBefore = document.documentElement.dataset.linuxdoFriendsTheme;
    await vi.advanceTimersByTimeAsync(100);

    expect(document.documentElement.dataset.linuxdoFriendsTheme).toBe(themeBefore);
    vi.useRealTimers();
  });

  it("removes stale markers when the friend set changes", async () => {
    const state = addFriendFromProfile(defaultAppState, {
      username: "Neil",
      name: "Neo",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    document.body.innerHTML = '<a href="/u/neil"><img class="avatar" src="/avatar.png" alt="">Neo</a>';

    const { markFriends } = await import("./contentScript");
    markFriends(state);
    markFriends(defaultAppState);

    expect(document.querySelectorAll(".linuxdo-friends-marker")).toHaveLength(0);
    expect(document.querySelector('a[href="/u/neil"]')?.textContent).toBe("Neo");
    expect(document.querySelector('a[href="/u/neil"]')?.querySelector(".linuxdo-friends-name-mark")).toBeNull();
    expect(document.querySelector("img")?.classList.contains("linuxdo-friends-friend-avatar")).toBe(false);
  });

  it("reapplies friend markers after Discourse-style in-page navigation", async () => {
    vi.useFakeTimers();
    const state = addFriendFromProfile(defaultAppState, {
      username: "Neil",
      name: "Neo",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    document.body.innerHTML = `
      <main id="main-outlet">
        <a id="initial-neil" href="/u/neil"><img class="avatar" src="/user_avatar/linux.do/neil/48/1.png" alt="">Neo</a>
        <a href="/u/other">Other</a>
      </main>
    `;
    const sendMessage = vi.fn(async () => ({ ok: true, data: state }));
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith({ type: "getState" }));
    await flushContentScriptAsyncWork();
    await waitForFriendMark("#initial-neil");
    document.getElementById("main-outlet")?.insertAdjacentHTML(
      "beforeend",
      '<a id="routed-neil" href="/u/neil"><img class="avatar" src="/user_avatar/linux.do/neil/48/1.png" alt="">Neo</a>'
    );
    window.history.pushState({}, "", "/u/neil");
    await waitForFriendMark("#routed-neil");

    const friendLink = document.querySelector<HTMLAnchorElement>("#routed-neil");
    expect(friendLink?.querySelector(".linuxdo-friends-name-mark")?.textContent).toBe("Neo");
    expect(friendLink?.querySelector("img")?.classList.contains("linuxdo-friends-friend-avatar")).toBe(true);
    vi.useRealTimers();
  });

  it("adds a profile page action button that can add the displayed user", async () => {
    window.history.replaceState({}, "", "/u/misaka7369/summary");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <img class="avatar" src="https://linux.do/user_avatar/linux.do/misaka7369/96/1.png" alt="">
        <div class="controls">
          <button class="btn btn-primary">私信</button>
          <button class="btn">取消关注</button>
          <button class="btn">添加用户标签</button>
        </div>
      </section>
    `;
    const addedState = addFriendFromProfile(defaultAppState, {
      username: "misaka7369",
      name: "星",
      avatarUrl: "https://linux.do/user_avatar/linux.do/misaka7369/96/1.png",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    const sendMessage = vi.fn(async (message: unknown) => {
      if (isHeartbeatMessage(message)) return { ok: true };
      if (isGetStateMessage(message)) return { ok: true, data: defaultAppState };
      if (isAddFriendFromKnownUserMessage(message)) return { ok: true, data: addedState };
      return { ok: true, data: defaultAppState };
    });
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await Promise.resolve();
    await Promise.resolve();

    const button = document.getElementById("linuxdo-friends-profile-action") as HTMLButtonElement | null;
    expect(button?.textContent).toBe("视奸");
    expect(button?.dataset.linuxdoFriendsActive).toBe("false");
    expect(Array.from(document.querySelectorAll(".controls > button")).map((item) => item.textContent)).toEqual([
      "私信",
      "取消关注",
      "视奸",
      "添加用户标签"
    ]);

    button?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledWith({
      type: "addFriendFromKnownUser",
      user: {
        username: "misaka7369",
        name: "星",
        avatarUrl: "https://linux.do/user_avatar/linux.do/misaka7369/96/1.png"
      }
    });
    expect(button?.textContent).toBe("取消视奸");
    expect(button?.dataset.linuxdoFriendsActive).toBe("true");
  });

  it("lets a profile page action remove an existing friend", async () => {
    const state = addFriendFromProfile(defaultAppState, {
      username: "misaka7369",
      name: "星",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    window.history.replaceState({}, "", "/u/misaka7369");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <div class="controls">
          <button class="btn">取消关注</button>
        </div>
      </section>
    `;
    const sendMessage = vi.fn(async (message: unknown) => {
      if (isHeartbeatMessage(message)) return { ok: true };
      if (isGetStateMessage(message)) return { ok: true, data: state };
      if (isRemoveFriendMessage(message)) return { ok: true, data: defaultAppState };
      return { ok: true, data: state };
    });
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await Promise.resolve();
    await Promise.resolve();

    const button = document.getElementById("linuxdo-friends-profile-action") as HTMLButtonElement | null;
    expect(button?.textContent).toBe("取消视奸");
    expect(button?.dataset.linuxdoFriendsActive).toBe("true");

    button?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledWith({ type: "removeFriend", username: "misaka7369" });
    expect(button?.textContent).toBe("视奸");
    expect(button?.dataset.linuxdoFriendsActive).toBe("false");
  });

  it("inserts profile page action as its own list item beside Discourse follow controls", async () => {
    const state = addFriendFromProfile(defaultAppState, {
      username: "misaka7369",
      name: "星",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    window.history.replaceState({}, "", "/u/misaka7369/summary");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <section class="controls">
          <ul>
            <li><button class="btn btn-primary compose-pm">私信</button></li>
            <li class="user-profile-controls-outlet notification-level"><summary class="btn">常规</summary></li>
            <li><button class="btn category-expert-endorse-btn">认可</button></li>
            <li class="user-profile-controls-outlet follow-button-container">
              <div class="ember-view"><button class="btn">取消关注</button></div>
            </li>
          </ul>
        </section>
      </section>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async (message: unknown) => {
          if (isHeartbeatMessage(message)) return { ok: true };
          if (isGetStateMessage(message)) return { ok: true, data: state };
          return { ok: true, data: state };
        }),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await Promise.resolve();
    await Promise.resolve();

    const controlItems = Array.from(document.querySelectorAll<HTMLElement>(".controls > ul > li"));
    const button = document.getElementById("linuxdo-friends-profile-action");
    expect(controlItems.map((item) => item.textContent?.trim())).toEqual(["私信", "常规", "认可", "取消关注", "取消视奸"]);
    expect(document.querySelector(".names > .linuxdo-friends-note-row")).not.toBeNull();
    expect(document.querySelector(".controls .linuxdo-friends-note-action")).toBeNull();
    expect(button?.closest(".follow-button-container")).toBeNull();
    expect(button?.closest("li")?.className).toBe("linuxdo-friends-action-wrapper");
  });

  it("adds a friend action to a user card popover", async () => {
    window.history.replaceState({}, "", "/t/topic/1");
    document.body.innerHTML = `
      <aside class="user-card">
        <a class="user-card-avatar" href="/u/misaka7369">
          <img class="avatar" src="https://linux.do/user_avatar/linux.do/misaka7369/96/1.png" alt="">
        </a>
        <div class="names"><a class="name" href="/u/misaka7369">星</a><a class="username" href="/u/misaka7369">@Misaka7369</a></div>
        <ul class="usercard-controls">
          <li><button class="btn btn-primary">私信</button></li>
          <li class="follow-button-container"><div class="ember-view"><button class="btn">关注</button></div></li>
        </ul>
      </aside>
    `;
    const addedState = addFriendFromProfile(defaultAppState, {
      username: "misaka7369",
      name: "星",
      avatarUrl: "https://linux.do/user_avatar/linux.do/misaka7369/96/1.png",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    const sendMessage = vi.fn(async (message: unknown) => {
      if (isHeartbeatMessage(message)) return { ok: true };
      if (isGetStateMessage(message)) return { ok: true, data: defaultAppState };
      if (isAddFriendFromKnownUserMessage(message)) return { ok: true, data: addedState };
      return { ok: true, data: defaultAppState };
    });
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await Promise.resolve();
    await Promise.resolve();

    const button = document.querySelector<HTMLButtonElement>('.user-card .linuxdo-friends-profile-action');
    expect(button?.id).toBe("");
    expect(button?.textContent).toBe("视奸");
    expect(button?.dataset.username).toBe("misaka7369");
    expect(button?.closest("li")?.className).toBe("linuxdo-friends-action-wrapper");
    expect(Array.from(document.querySelectorAll(".user-card .usercard-controls > li")).map((item) => item.textContent?.trim())).toEqual([
      "私信",
      "关注",
      "视奸"
    ]);

    button?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledWith({
      type: "addFriendFromKnownUser",
      user: {
        username: "misaka7369",
        name: "星",
        avatarUrl: "https://linux.do/user_avatar/linux.do/misaka7369/96/1.png"
      }
    });
    expect(button?.textContent).toBe("取消视奸");
  });

  it("lets a user card friend action remove an existing friend", async () => {
    const state = addFriendFromProfile(defaultAppState, {
      username: "misaka7369",
      name: "星",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    window.history.replaceState({}, "", "/t/topic/1");
    document.body.innerHTML = `
      <aside class="user-card" data-username="Misaka7369">
        <div class="names"><span class="name">星</span><span class="username">@Misaka7369</span></div>
        <ul class="usercard-controls">
          <li><button class="btn">关注</button></li>
        </ul>
      </aside>
    `;
    const sendMessage = vi.fn(async (message: unknown) => {
      if (isHeartbeatMessage(message)) return { ok: true };
      if (isGetStateMessage(message)) return { ok: true, data: state };
      if (isRemoveFriendMessage(message)) return { ok: true, data: defaultAppState };
      return { ok: true, data: state };
    });
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await Promise.resolve();
    await Promise.resolve();

    const button = document.querySelector<HTMLButtonElement>('.user-card .linuxdo-friends-profile-action');
    expect(button?.textContent).toBe("取消视奸");
    expect(button?.dataset.linuxdoFriendsActive).toBe("true");

    button?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledWith({ type: "removeFriend", username: "misaka7369" });
    expect(button?.textContent).toBe("视奸");
  });

  it("shows and edits a profile friend note without duplicating injected nodes", async () => {
    const friendState = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "misaka7369",
        name: "星",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "misaka7369",
      { note: "旧备注" }
    );
    const savedState = updateFriend(friendState, "misaka7369", { note: "新备注" });
    window.history.replaceState({}, "", "/u/misaka7369");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <div class="controls">
          <button class="btn">取消关注</button>
        </div>
      </section>
    `;
    const sendMessage = vi.fn(async (message: unknown) => {
      if (isHeartbeatMessage(message)) return { ok: true };
      if (isGetStateMessage(message)) return { ok: true, data: friendState };
      if (isUpdateFriendMessage(message)) return { ok: true, data: savedState };
      return { ok: true, data: friendState };
    });
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();
    await waitForNotePreview("旧备注");

    expect(friendNotePreviewText()).toBe("旧备注");
    expect(friendNotePreviewRoot()?.classList.contains("linuxdo-friends-menu-root")).toBe(true);
    expect(friendNotePreviewRoot()?.dataset.linuxdoFriendsTheme).toBe("light");
    expect(friendNotePreviewStyleElement()).not.toBeNull();
    expect(friendNotePreviewElement()?.getAttribute("data-surface")).toBe("profile");
    expect(friendNotePreviewElement()?.getAttribute("data-tooltip-portal")).toBe("provided");
    const noteRow = friendNoteRowHost();
    expect(noteRow?.parentElement).toBe(document.querySelector(".user-main .names"));
    expect(noteRow?.previousElementSibling?.classList.contains("username")).toBe(true);
    expect(noteRow?.parentElement?.classList.contains("linuxdo-friends-note-container")).toBe(true);
    const profileEditButton = friendNoteEditButton();
    expect(profileEditButton?.querySelector("svg")).not.toBeNull();
    expect(profileEditButton?.classList.contains("has-note")).toBe(true);
    expect(profileEditButton?.dataset.note).toBe("旧备注");
    expect(profileEditButton?.dataset.showNoteTooltip).toBe("true");
    expect(profileEditButton?.dataset.tooltipPortal).toBe("provided");
    const tooltipHost = document.getElementById("linuxdo-friends-note-tooltip-layer");
    const tooltipRoot = tooltipHost?.shadowRoot?.querySelector<HTMLElement>(".linuxdo-friends-note-tooltip-root");
    expect(tooltipHost?.parentElement).toBe(document.body);
    expect(tooltipRoot?.classList.contains("linuxdo-friends-menu-root")).toBe(true);
    expect(tooltipRoot?.dataset.linuxdoFriendsTheme).toBe("light");
    expect(tooltipHost?.shadowRoot?.querySelector("style")).not.toBeNull();
    expect(document.querySelectorAll(".linuxdo-friends-note-row")).toHaveLength(1);
    expect(document.querySelectorAll(".linuxdo-friends-note-action")).toHaveLength(0);

    friendNoteEditButton()?.click();
    const dialog = await waitForFriendNoteDialog();
    const textarea = dialog.querySelector("textarea") as HTMLTextAreaElement;
    expect(dialog.getAttribute("data-username")).toBe("misaka7369");
    const dialogHost = document.getElementById("linuxdo-friends-note-dialog");
    expect(dialogHost?.shadowRoot?.querySelector(".linuxdo-friends-note-dialog-root")?.classList.contains("linuxdo-friends-menu-root")).toBe(true);
    expect(dialogHost?.shadowRoot?.querySelector("style")).not.toBeNull();
    expect(textarea.value).toBe("旧备注");
    textarea.value = "新备注";
    dialog.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushContentScriptAsyncWork();

    expect(sendMessage).toHaveBeenCalledWith({ type: "updateFriend", username: "misaka7369", patch: { note: "新备注" } });
    expect(document.getElementById("linuxdo-friends-note-dialog")).toBeNull();
    await waitForNotePreview("新备注");
  });

  it("shows a user-card friend note and keeps the editor alive after the card disappears", async () => {
    const friendState = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "misaka7369",
        name: "星",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "misaka7369",
      { note: "卡片备注" }
    );
    const savedState = updateFriend(friendState, "misaka7369", { note: "卡片新备注" });
    window.history.replaceState({}, "", "/t/topic/1");
    document.body.innerHTML = `
      <aside class="user-card" data-username="Misaka7369">
        <div class="names"><span class="name">星</span><span class="username">@Misaka7369</span></div>
        <ul class="usercard-controls">
          <li><button class="btn">关注</button></li>
        </ul>
      </aside>
    `;
    const sendMessage = vi.fn(async (message: unknown) => {
      if (isHeartbeatMessage(message)) return { ok: true };
      if (isGetStateMessage(message)) return { ok: true, data: friendState };
      if (isUpdateFriendMessage(message)) return { ok: true, data: savedState };
      return { ok: true, data: friendState };
    });
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();
    await waitForNotePreview("卡片备注");

    expect(friendNotePreviewText(".user-card .linuxdo-friends-note-row")).toBe("卡片备注");
    expect(friendNotePreviewElement(".user-card .linuxdo-friends-note-row")?.getAttribute("data-surface")).toBe("user-card");
    const cardNoteRow = friendNoteRowHost(".user-card .linuxdo-friends-note-row");
    expect(cardNoteRow?.parentElement).toBe(document.querySelector(".user-card .names"));
    expect(cardNoteRow?.previousElementSibling?.classList.contains("username")).toBe(true);
    const cardEditButton = friendNoteEditButton(".user-card .linuxdo-friends-note-row");
    expect(cardEditButton?.classList.contains("has-note")).toBe(true);
    expect(cardEditButton?.dataset.note).toBe("卡片备注");
    expect(cardEditButton?.dataset.showNoteTooltip).toBe("true");
    expect(cardEditButton?.dataset.tooltipPortal).toBe("provided");
    cardEditButton?.click();
    const dialog = await waitForFriendNoteDialog();
    const detachedPreviewHost = friendNoteRowHost(".user-card .linuxdo-friends-note-row");
    document.querySelector(".user-card")?.remove();
    await vi.waitFor(() => expect(detachedPreviewHost?.shadowRoot?.querySelector(".mock-note-preview")).toBeNull());
    const textarea = dialog.querySelector("textarea") as HTMLTextAreaElement;
    textarea.value = "卡片新备注";
    dialog.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushContentScriptAsyncWork();

    expect(sendMessage).toHaveBeenCalledWith({ type: "updateFriend", username: "misaka7369", patch: { note: "卡片新备注" } });
    expect(document.getElementById("linuxdo-friends-note-dialog")).toBeNull();
  });

  it("shows an editable placeholder for empty profile and user-card notes", async () => {
    const baseState = addFriendFromProfile(defaultAppState, {
      username: "misaka7369",
      name: "星",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    const friendState = {
      ...baseState,
      friends: {
        ...baseState.friends,
        misaka7369: {
          ...baseState.friends.misaka7369,
          note: " \n "
        }
      }
    };
    window.history.replaceState({}, "", "/u/misaka7369");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <div class="controls"><button class="btn">取消关注</button></div>
      </section>
      <aside class="user-card" data-username="Misaka7369">
        <div class="names"><span class="name">星</span><span class="username">@Misaka7369</span></div>
        <ul class="usercard-controls"><li><button class="btn">关注</button></li></ul>
      </aside>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async (message: unknown) => {
          if (isHeartbeatMessage(message)) return { ok: true };
          return { ok: true, data: friendState };
        }),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();
    await vi.waitFor(() => expect(document.querySelectorAll(".linuxdo-friends-note-row")).toHaveLength(2));

    const profileSelector = ".user-main .linuxdo-friends-note-row";
    const cardSelector = ".user-card .linuxdo-friends-note-row";
    await vi.waitFor(() => {
      expect(friendNotePlaceholder(profileSelector)).not.toBeNull();
      expect(friendNotePlaceholder(cardSelector)).not.toBeNull();
    });
    expect(friendNotePlaceholder(profileSelector)?.textContent).toBe("视奸备注");
    expect(friendNotePlaceholder(cardSelector)?.textContent).toBe("视奸备注");
    expect(friendNotePreviewElement(profileSelector)).toBeNull();
    expect(friendNotePreviewElement(cardSelector)).toBeNull();
    expect(friendNoteEditButton(profileSelector)?.classList.contains("is-empty")).toBe(true);
    expect(friendNoteEditButton(cardSelector)?.classList.contains("is-empty")).toBe(true);
    expect(friendNoteEditButton(profileSelector)?.dataset.showNoteTooltip).toBe("true");
    expect(friendNoteEditButton(cardSelector)?.dataset.showNoteTooltip).toBe("true");
    expect(friendNoteEditButton(profileSelector)?.dataset.tooltipPortal).toBe("default");
    expect(friendNoteEditButton(cardSelector)?.dataset.tooltipPortal).toBe("default");
    expect(document.getElementById("linuxdo-friends-note-tooltip-layer")).toBeNull();

    friendNotePlaceholder(profileSelector)?.click();
    const profileDialog = await waitForFriendNoteDialog();
    expect(profileDialog.getAttribute("data-username")).toBe("misaka7369");
    profileDialog.querySelectorAll<HTMLButtonElement>("button")[1]?.click();
    await flushContentScriptAsyncWork();

    friendNoteEditButton(cardSelector)?.click();
    const cardDialog = await waitForFriendNoteDialog();
    expect(cardDialog.getAttribute("data-username")).toBe("misaka7369");
  });

  it("reinjects the note row after user-card DOM rebuilds and route changes", async () => {
    const friendState = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "misaka7369",
        name: "星",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "misaka7369",
      { note: "重建备注" }
    );
    window.history.replaceState({}, "", "/t/topic/1");
    document.body.innerHTML = `
      <aside class="user-card" data-username="Misaka7369">
        <div class="names"><span class="name">星</span><span class="username">@Misaka7369</span></div>
        <ul class="usercard-controls"><li><button class="btn">关注</button></li></ul>
      </aside>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async (message: unknown) => {
          if (isHeartbeatMessage(message)) return { ok: true };
          return { ok: true, data: friendState };
        }),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await waitForNotePreview("重建备注");
    const originalHost = friendNoteRowHost(".user-card .linuxdo-friends-note-row");
    const replacementNames = document.createElement("div");
    replacementNames.className = "names";
    replacementNames.innerHTML = '<span class="name">星</span><span class="username">@Misaka7369</span>';
    document.querySelector(".user-card .names")?.replaceWith(replacementNames);

    await vi.waitFor(() => expect(friendNotePreviewText(".user-card .linuxdo-friends-note-row")).toBe("重建备注"));
    expect(friendNoteRowHost(".user-card .linuxdo-friends-note-row")).not.toBe(originalHost);
    expect(originalHost?.shadowRoot?.querySelector(".mock-note-preview")).toBeNull();
    expect(document.querySelectorAll(".linuxdo-friends-note-row")).toHaveLength(1);

    window.history.pushState({}, "", "/u/misaka7369");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <div class="controls"><button class="btn">取消关注</button></div>
      </section>
    `;

    await vi.waitFor(() => expect(friendNotePreviewText(".user-main .linuxdo-friends-note-row")).toBe("重建备注"));
    expect(document.querySelectorAll(".linuxdo-friends-note-row")).toHaveLength(1);
    expect(friendNoteRowHost(".user-main .linuxdo-friends-note-row")?.parentElement).toBe(document.querySelector(".user-main .names"));
  });

  it("does not show note preview or note editor action for non-friends", async () => {
    window.history.replaceState({}, "", "/u/misaka7369");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <div class="controls">
          <button class="btn">关注</button>
        </div>
      </section>
      <aside class="user-card" data-username="Other">
        <div class="names"><span class="name">Other</span></div>
        <ul class="usercard-controls"><li><button class="btn">关注</button></li></ul>
      </aside>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async (message: unknown) => {
          if (isHeartbeatMessage(message)) return { ok: true };
          return { ok: true, data: defaultAppState };
        }),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();

    expect(document.querySelectorAll(".linuxdo-friends-note-row")).toHaveLength(0);
    expect(document.querySelectorAll(".linuxdo-friends-note-action")).toHaveLength(0);
    expect(document.getElementById("linuxdo-friends-profile-action")?.textContent).toBe("视奸");
  });

  it("keeps a profile note dialog open with draft and error when save fails", async () => {
    const friendState = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "misaka7369",
        name: "星",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "misaka7369",
      { note: "旧备注" }
    );
    window.history.replaceState({}, "", "/u/misaka7369");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <div class="controls">
          <button class="btn">取消关注</button>
        </div>
      </section>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async (message: unknown) => {
          if (isHeartbeatMessage(message)) return { ok: true };
          if (isGetStateMessage(message)) return { ok: true, data: friendState };
          if (isUpdateFriendMessage(message)) return { ok: false, error: "后台拒绝" };
          return { ok: true, data: friendState };
        }),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();

    (await waitForFriendNoteEditButton())?.click();
    const dialog = await waitForFriendNoteDialog();
    const textarea = dialog.querySelector("textarea") as HTMLTextAreaElement;
    textarea.value = "失败草稿";
    dialog.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushContentScriptAsyncWork();

    expect(document.getElementById("linuxdo-friends-note-dialog")).not.toBeNull();
    expect((dialog.querySelector("textarea") as HTMLTextAreaElement).value).toBe("失败草稿");
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("后台拒绝"));
  });

  it("keeps a profile note dialog open with draft and error when save rejects", async () => {
    const friendState = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "misaka7369",
        name: "星",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "misaka7369",
      { note: "旧备注" }
    );
    window.history.replaceState({}, "", "/u/misaka7369");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <div class="controls">
          <button class="btn">取消关注</button>
        </div>
      </section>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async (message: unknown) => {
          if (isHeartbeatMessage(message)) return { ok: true };
          if (isGetStateMessage(message)) return { ok: true, data: friendState };
          if (isUpdateFriendMessage(message)) throw new Error("runtime disconnected");
          return { ok: true, data: friendState };
        }),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();

    (await waitForFriendNoteEditButton())?.click();
    const dialog = await waitForFriendNoteDialog();
    const textarea = dialog.querySelector("textarea") as HTMLTextAreaElement;
    textarea.value = "异常草稿";
    dialog.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushContentScriptAsyncWork();

    expect(document.getElementById("linuxdo-friends-note-dialog")).not.toBeNull();
    expect((dialog.querySelector("textarea") as HTMLTextAreaElement).value).toBe("异常草稿");
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("runtime disconnected"));
  });

  it("clears notes and closes an open editor when storage refresh removes the friend", async () => {
    const friendState = updateFriend(
      addFriendFromProfile(defaultAppState, {
        username: "misaka7369",
        name: "星",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      "misaka7369",
      { note: "待清除" }
    );
    const clearedState = updateFriend(friendState, "misaka7369", { note: "" });
    window.history.replaceState({}, "", "/u/misaka7369");
    document.body.innerHTML = `
      <section class="user-main">
        <div class="names"><h1>星</h1><span class="username">Misaka7369</span></div>
        <div class="controls">
          <button class="btn">取消关注</button>
        </div>
      </section>
    `;
    const storageListeners: Array<(changes: Record<string, unknown>, areaName: string) => void> = [];
    const sendMessage = vi.fn(async (message: unknown) => {
      if (isHeartbeatMessage(message)) return { ok: true };
      if (isGetStateMessage(message)) return { ok: true, data: storageListeners.length > 0 ? defaultAppState : friendState };
      if (isUpdateFriendMessage(message)) return { ok: true, data: clearedState };
      return { ok: true, data: friendState };
    });
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn((listener: (changes: Record<string, unknown>, areaName: string) => void) => {
            storageListeners.push(listener);
          })
        }
      }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();

    (await waitForFriendNoteEditButton())?.click();
    const dialog = await waitForFriendNoteDialog();
    (dialog.querySelector("textarea") as HTMLTextAreaElement).value = "";
    dialog.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushContentScriptAsyncWork();
    expect(sendMessage).toHaveBeenCalledWith({ type: "updateFriend", username: "misaka7369", patch: { note: "" } });
    await vi.waitFor(() => expect(friendNotePlaceholder()?.textContent).toBe("视奸备注"));
    expect(friendNotePreviewElement()).toBeNull();

    friendNotePlaceholder()?.click();
    await waitForFriendNoteDialog();
    storageListeners[0]?.({}, "local");
    await flushContentScriptAsyncWork();

    expect(document.getElementById("linuxdo-friends-note-dialog")).toBeNull();
    expect(document.querySelector(".linuxdo-friends-note-row")).toBeNull();
  });

  it("injects a page launcher before the current-user header item and opens the native user menu friends tab", async () => {
    document.body.innerHTML = `
      <ul class="d-header-icons">
        <li class="header-dropdown-toggle locale-toggle"><button>ZH</button></li>
        <li class="header-dropdown-toggle current-user">
          <button id="toggle-current-user" class="current-user">me</button>
        </li>
      </ul>
    `;
    document.getElementById("toggle-current-user")?.addEventListener("click", () => {
      document.body.insertAdjacentHTML(
        "beforeend",
        `
          <div class="user-menu revamped menu-panel">
            <div class="panel-body">
              <div class="panel-body-contents">
                <div class="quick-access-panel">native notifications</div>
                <div class="menu-tabs-container" role="tablist">
                  <div class="top-tabs tabs-list">
                    <a id="user-menu-button-all-notifications" class="btn btn-flat btn-icon no-text user-menu-tab active" role="tab" aria-selected="true">native</a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        `
      );
    });
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { ensureLauncher } = await import("./contentScript");
    ensureLauncher();
    const launcher = document.getElementById("linuxdo-friends-launcher") as HTMLButtonElement | null;

    expect(launcher).toBeTruthy();
    expect(launcher?.className).toContain("btn");
    expect(launcher?.className).toContain("btn-flat");
    expect(launcher?.querySelector("svg")?.className.baseVal).toContain("d-icon-user-group");
    expect(launcher?.querySelector("use")?.getAttribute("href")).toBe("#user-group");
    const headerItems = Array.from(document.querySelectorAll(".d-header-icons > li"));
    expect(headerItems.map((item) => item.className)).toEqual([
      "header-dropdown-toggle locale-toggle",
      "header-dropdown-toggle linuxdo-friends-header-item",
      "header-dropdown-toggle current-user"
    ]);
    expect(headerItems[1].querySelector("#linuxdo-friends-launcher")).toBe(launcher);

    launcher?.click();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const userMenuPanel = document.getElementById("linuxdo-friends-user-menu-panel");
    expect(userMenuPanel?.shadowRoot?.querySelector(".linuxdo-friends-menu-root")).toBeTruthy();
    expect(document.getElementById("linuxdo-friends-user-menu-tab")?.className).toContain("active");
    expect(document.querySelector("[id^='linuxdo-friends-panel-host'], .linuxdo-friends-inpage-root")).toBeNull();
  });

  it("falls back to direct insertion before a simple current-user button", async () => {
    document.body.innerHTML = '<div class="d-header-icons"><button class="current-user">me</button></div>';
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { ensureLauncher } = await import("./contentScript");
    ensureLauncher();

    const launcher = document.getElementById("linuxdo-friends-launcher") as HTMLButtonElement | null;
    expect(launcher).toBeTruthy();
    expect(document.querySelector(".d-header-icons")?.firstElementChild).toBe(launcher);
  });

  it("repositions the launcher when Discourse rebuilds the header after an early insertion", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div class="loading-header"></div>';
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { ensureLauncher } = await import("./contentScript");
    ensureLauncher();
    const launcher = document.getElementById("linuxdo-friends-launcher") as HTMLButtonElement | null;
    expect(launcher).toBeTruthy();
    expect(launcher?.parentElement).toBe(document.body);
    expect(launcher?.style.position).toBe("fixed");

    document.body.insertAdjacentHTML(
      "beforeend",
      `
        <ul class="d-header-icons">
          <li class="header-dropdown-toggle locale-toggle"><button>ZH</button></li>
          <li class="header-dropdown-toggle current-user">
            <button id="toggle-current-user" class="current-user">me</button>
          </li>
        </ul>
      `
    );

    await vi.runOnlyPendingTimersAsync();
    const headerItems = Array.from(document.querySelectorAll(".d-header-icons > li"));
    expect(headerItems.map((item) => item.className)).toEqual([
      "header-dropdown-toggle locale-toggle",
      "header-dropdown-toggle linuxdo-friends-header-item",
      "header-dropdown-toggle current-user"
    ]);
    expect(headerItems[1].querySelector("#linuxdo-friends-launcher")).toBe(launcher);
    expect(launcher?.style.position).toBe("relative");
    expect(document.body.querySelector(":scope > #linuxdo-friends-launcher")).toBeNull();

    vi.useRealTimers();
  });

  it("sends page heartbeats and leaves the launcher indicator hidden when the extension responds", async () => {
    document.body.innerHTML = '<div class="d-header-icons"><button class="current-user">me</button></div>';
    const sendMessage = vi.fn(async (message: unknown) =>
      isHeartbeatMessage(message)
        ? { status: "connected", connectedCount: 1, staleCount: 0, heartbeats: [], updatedAt: new Date().toISOString() }
        : isGetPageScriptStatusMessage(message)
          ? { ok: true, data: { status: "connected", connectedCount: 1, staleCount: 0, heartbeats: [], updatedAt: new Date().toISOString() } }
          : { ok: true, data: defaultAppState }
    );
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { ensureLauncher } = await import("./contentScript");
    ensureLauncher();
    await Promise.resolve();
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "linuxdoFriends.pageHeartbeat",
        status: "ready",
        hasLauncher: expect.any(Boolean)
      })
    );
    const dot = document.querySelector<HTMLElement>("#linuxdo-friends-launcher .linuxdo-friends-launcher-status-dot");
    expect(dot?.textContent).toBe("×");
    expect(dot?.style.display).toBe("none");
  });

  it("keeps the page heartbeat ready when ordinary page content mentions challenge text", async () => {
    document.title = "后端服务人机验证讨论 - Linux.do";
    document.body.innerHTML = "<article>Just a moment... Enable JavaScript and cookies to continue</article>";
    const sendMessage = vi.fn(async (message: unknown) =>
      isHeartbeatMessage(message)
        ? { status: "connected", connectedCount: 1, staleCount: 0, heartbeats: [], updatedAt: new Date().toISOString() }
        : { ok: true, data: defaultAppState }
    );
    vi.stubGlobal("chrome", {
      runtime: { sendMessage, onMessage: { addListener: vi.fn() } },
      storage: { local: createMockLocalStorage(), onChanged: { addListener: vi.fn() } }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();

    expect(heartbeatMessages(sendMessage)).toContainEqual(expect.objectContaining({ status: "ready" }));
  });

  it.each([
    '<script src="/cdn-cgi/challenge-platform/scripts/precursor/main.js"></script>',
    '<script src="/cdn-cgi/challenge-platform/h/g/jsd/r/abc123"></script>',
    '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>'
  ])("keeps the page heartbeat ready with an ordinary Cloudflare script %s", async (script) => {
    document.head.innerHTML = script;
    document.title = "LINUX DO - 新的理想型社区";
    document.body.innerHTML = "<article>正常主题内容</article>";
    const sendMessage = vi.fn(async () => ({ ok: true, data: defaultAppState }));
    vi.stubGlobal("chrome", {
      runtime: { sendMessage, onMessage: { addListener: vi.fn() } },
      storage: { local: createMockLocalStorage(), onChanged: { addListener: vi.fn() } }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();

    expect(heartbeatMessages(sendMessage)).toContainEqual(expect.objectContaining({ status: "ready" }));
    expect(heartbeatMessages(sendMessage)).not.toContainEqual(expect.objectContaining({ status: "challenge" }));
  });

  it.each(["ready", "challenge"])("answers a read-only page status probe with the same %s status as the heartbeat", async (status) => {
    document.title = status === "challenge" ? "Just a moment..." : "普通主题 - LINUX DO";
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | undefined;
    const sendMessage = vi.fn(async () => ({ ok: true, data: defaultAppState }));
    const local = createMockLocalStorage();
    const getStorage = vi.spyOn(local, "get");
    vi.stubGlobal("fetch", vi.fn());
    vi.stubGlobal("chrome", {
      runtime: { sendMessage, onMessage: { addListener: vi.fn((callback) => { listener = callback; }) } },
      storage: { local, onChanged: { addListener: vi.fn() } }
    });
    await import("./contentScript");
    await flushContentScriptAsyncWork();
    const heartbeat = heartbeatMessages(sendMessage).at(-1) as ContentScriptHeartbeatMessage | undefined;
    const callsBefore = sendMessage.mock.calls.length;
    const readsBefore = getStorage.mock.calls.length;
    const sendResponse = vi.fn();

    expect(listener?.({ type: "linuxdoFriends.getPageStatus" }, {}, sendResponse)).toBe(true);
    await Promise.resolve();

    expect(sendResponse).toHaveBeenCalledWith({
      ok: true,
      page: {
        url: location.href,
        title: document.title,
        status: heartbeat?.status,
        hasLauncher: Boolean(document.getElementById("linuxdo-friends-launcher"))
      }
    });
    expect(heartbeat?.status).toBe(status);
    expect(sendMessage).toHaveBeenCalledTimes(callsBefore);
    expect(getStorage).toHaveBeenCalledTimes(readsBefore);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the page heartbeat ready for an embedded Turnstile response field", async () => {
    document.title = "LINUX DO - 新的理想型社区";
    document.body.innerHTML = `
      <div class="cf-turnstile">
        <div>
          <input id="cf-chl-widget-5dysa_response" name="cf-turnstile-response" type="hidden">
        </div>
      </div>
    `;
    const sendMessage = vi.fn(async (message: unknown) =>
      isHeartbeatMessage(message)
        ? { status: "connected", connectedCount: 1, staleCount: 0, heartbeats: [], updatedAt: new Date().toISOString() }
        : { ok: true, data: defaultAppState }
    );
    vi.stubGlobal("chrome", {
      runtime: { sendMessage, onMessage: { addListener: vi.fn() } },
      storage: { local: createMockLocalStorage(), onChanged: { addListener: vi.fn() } }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();

    expect(heartbeatMessages(sendMessage)).toContainEqual(expect.objectContaining({ status: "ready" }));
    expect(heartbeatMessages(sendMessage)).not.toContainEqual(expect.objectContaining({ status: "challenge" }));
  });

  it.each([
    ["exact challenge title", "Just a moment...", "", ""],
    ["challenge running container", "LINUX DO", "", '<main id="challenge-running"></main>'],
    ["challenge error element", "LINUX DO", "", '<span id="challenge-error-text"></span>'],
    ["challenge platform script", "LINUX DO", '<script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"></script>', ""],
    ["challenge platform form", "LINUX DO", "", '<form action="/cdn-cgi/challenge-platform/h/g/flow/ov1"></form>']
  ])("marks the page heartbeat as challenged for %s", async (_case, title, headMarkup, bodyMarkup) => {
    document.head.innerHTML = headMarkup;
    document.title = title;
    document.body.innerHTML = bodyMarkup;
    const sendMessage = vi.fn(async (message: unknown) =>
      isHeartbeatMessage(message)
        ? { status: "challenge", connectedCount: 0, staleCount: 0, heartbeats: [], updatedAt: new Date().toISOString() }
        : { ok: true, data: defaultAppState }
    );
    vi.stubGlobal("chrome", {
      runtime: { sendMessage, onMessage: { addListener: vi.fn() } },
      storage: { local: createMockLocalStorage(), onChanged: { addListener: vi.fn() } }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();

    expect(heartbeatMessages(sendMessage)).toContainEqual(expect.objectContaining({ status: "challenge" }));
  });

  it("reports ready after a challenge page becomes a normal page with an embedded Turnstile widget", async () => {
    vi.useFakeTimers();
    document.title = "Just a moment...";
    document.body.innerHTML = '<main id="challenge-running"></main>';
    const sendMessage = vi.fn(async (message: unknown) =>
      isHeartbeatMessage(message)
        ? { status: "connected", connectedCount: 1, staleCount: 0, heartbeats: [], updatedAt: new Date().toISOString() }
        : { ok: true, data: defaultAppState }
    );
    vi.stubGlobal("chrome", {
      runtime: { sendMessage, onMessage: { addListener: vi.fn() } },
      storage: { local: createMockLocalStorage(), onChanged: { addListener: vi.fn() } }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();
    expect(heartbeatMessages(sendMessage)).toContainEqual(expect.objectContaining({ status: "challenge" }));
    sendMessage.mockClear();

    document.body.innerHTML = `
      <div class="cf-turnstile">
        <input id="cf-chl-widget-ready_response" name="cf-turnstile-response" type="hidden">
      </div>
    `;
    document.title = "LINUX DO - 新的理想型社区";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(350);

    const recoveredHeartbeats = heartbeatMessages(sendMessage);
    expect(recoveredHeartbeats).toContainEqual(expect.objectContaining({ status: "ready", title: "LINUX DO - 新的理想型社区" }));
    expect(recoveredHeartbeats).not.toContainEqual(expect.objectContaining({ status: "challenge" }));
    vi.useRealTimers();
  });

  it("refreshes the page heartbeat promptly when the page title changes", async () => {
    vi.useFakeTimers();
    document.title = "旧主题 - Linux.do";
    document.body.innerHTML = '<div class="d-header-icons"><button class="current-user">me</button></div>';
    const sendMessage = vi.fn(async (message: unknown) =>
      isHeartbeatMessage(message)
        ? { status: "connected", connectedCount: 1, staleCount: 0, heartbeats: [], updatedAt: new Date().toISOString() }
        : { ok: true, data: defaultAppState }
    );
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    await import("./contentScript");
    await flushContentScriptAsyncWork();
    sendMessage.mockClear();

    document.title = "过渡标题 - Linux.do";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);
    document.title = "新主题 - Linux.do";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(349);
    expect(heartbeatMessages(sendMessage)).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);

    expect(heartbeatMessages(sendMessage)).toEqual([
      expect.objectContaining({
        type: "linuxdoFriends.pageHeartbeat",
        title: "新主题 - Linux.do"
      })
    ]);
    vi.useRealTimers();
  });

  it("shows a red x on the launcher only when page heartbeat delivery fails", async () => {
    document.body.innerHTML = '<div class="d-header-icons"><button class="current-user">me</button></div>';
    const sendMessage = vi.fn(async (message: unknown) => {
      if (isHeartbeatMessage(message)) throw new Error("runtime disconnected");
      return { ok: true, data: defaultAppState };
    });
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { ensureLauncher } = await import("./contentScript");
    ensureLauncher();
    await Promise.resolve();
    await Promise.resolve();

    const dot = document.querySelector<HTMLElement>("#linuxdo-friends-launcher .linuxdo-friends-launcher-status-dot");
    expect(dot?.textContent).toBe("×");
    expect(dot?.style.display).toBe("grid");
    expect(dot?.style.color).toBe("rgb(239, 68, 68)");
  });

  it("adds a friends tab to the user avatar menu and mounts the in-page app inside it", async () => {
    document.documentElement.dataset.theme = "light";
    document.body.innerHTML = `
      <div class="user-menu revamped menu-panel">
        <div class="panel-body">
          <div class="panel-body-contents">
            <div class="quick-access-panel">native notifications</div>
            <div class="menu-tabs-container" role="tablist">
              <div class="top-tabs tabs-list">
                <a id="user-menu-button-all-notifications" class="btn btn-flat btn-icon no-text user-menu-tab active" role="tab" aria-selected="true">native</a>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { enhanceUserMenu } = await import("./contentScript");
    enhanceUserMenu();
    const tab = document.getElementById("linuxdo-friends-user-menu-tab") as HTMLButtonElement | null;
    expect(tab).toBeTruthy();

    tab?.click();
    await Promise.resolve();
    await Promise.resolve();

    const panel = document.getElementById("linuxdo-friends-user-menu-panel");
    const overlayHost = document.getElementById("linuxdo-friends-user-menu-overlay-host");
    const overlayRoot = overlayHost?.shadowRoot?.querySelector<HTMLElement>(".linuxdo-friends-overlay-root");
    const nativePanel = document.querySelector<HTMLElement>(".quick-access-panel");
    const pageStyle = document.getElementById("linuxdo-friends-page-style")?.textContent ?? "";
    const menuRoot = panel?.shadowRoot?.querySelector<HTMLElement>(".linuxdo-friends-menu-root");
    const menu = document.querySelector<HTMLElement>(".user-menu");
    expect(menuRoot).toBeTruthy();
    expect(menuRoot?.dataset.linuxdoFriendsTheme).toBe("light");
    expect(overlayHost?.parentElement).toBe(menu);
    expect(document.querySelector(".panel-body-contents")?.contains(overlayHost ?? null)).toBe(false);
    expect(overlayHost?.style.position).toBe("fixed");
    expect(overlayHost?.style.pointerEvents).toBe("none");
    expect(overlayRoot?.classList.contains("linuxdo-friends-menu-root")).toBe(true);
    expect(overlayRoot?.dataset.linuxdoFriendsTheme).toBe("light");
    expect(overlayHost?.shadowRoot?.querySelector("style")?.textContent).toContain(".linuxdo-friends-overlay-root > *");
    expect(panel?.shadowRoot?.querySelector("style")?.textContent).toContain(".linuxdo-friends-menu-root .modal-backdrop");
    expect(panel?.shadowRoot?.querySelector("style")?.textContent).toContain("position: absolute");
    expect(panel?.shadowRoot?.querySelector("style")?.textContent).toContain("overflow-y: auto");
    expect(panel?.shadowRoot?.querySelector("style")?.textContent).toContain("height: auto");
    expect(panel?.shadowRoot?.querySelector("style")?.textContent).toContain("color-scheme: inherit");
    expect(panel?.shadowRoot?.querySelector("style")?.textContent).toContain("background: var(--app-bg)");
    expect(panel?.shadowRoot?.querySelector("style")?.textContent).toContain(".linuxdo-friends-menu-root .modal-head .icon-button");
    expect(panel?.shadowRoot?.querySelector("style")?.textContent).toContain("grid-column: 2");
    expect(panel?.shadowRoot?.querySelector("style")?.textContent).toContain("grid-row: 1");
    expect(panel?.previousElementSibling?.className).toContain("menu-tabs-container");
    expect(tab?.querySelector("svg")?.className.baseVal).toContain("d-icon-user-group");
    expect(tab?.querySelector("use")?.getAttribute("href")).toBe("#user-group");
    expect(pageStyle).not.toContain("#linuxdo-friends-user-menu-tab svg");
    expect(nativePanel?.style.display).toBe("none");
    expect(tab?.className).toContain("active");
    expect(document.getElementById("user-menu-button-all-notifications")?.className).not.toContain("active");
  });

  it("keeps in-page overlay events inside the native user menu and removes the overlay on close", async () => {
    document.body.innerHTML = `
      <div class="user-menu revamped menu-panel">
        <div class="panel-body">
          <div class="panel-body-contents">
            <div class="menu-tabs-container" role="tablist">
              <div class="top-tabs tabs-list">
                <button id="user-menu-button-all-notifications" class="btn user-menu-tab active" role="tab" aria-selected="true">native</button>
              </div>
            </div>
            <div class="quick-access-panel">native notifications</div>
          </div>
        </div>
      </div>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { enhanceUserMenu } = await import("./contentScript");
    enhanceUserMenu();
    document.getElementById("linuxdo-friends-user-menu-tab")?.click();
    await Promise.resolve();
    await Promise.resolve();

    const menu = document.querySelector<HTMLElement>(".user-menu");
    const overlayRoot = document
      .getElementById("linuxdo-friends-user-menu-overlay-host")
      ?.shadowRoot?.querySelector<HTMLElement>(".linuxdo-friends-overlay-root");
    const overlayChild = document.createElement("button");
    overlayChild.textContent = "portal action";
    overlayRoot?.append(overlayChild);
    const paths: EventTarget[][] = [];
    menu?.addEventListener("pointerdown", (event) => paths.push(event.composedPath()), true);

    overlayChild.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }));

    expect(paths).toHaveLength(1);
    expect(paths[0]).toContain(overlayChild);
    expect(paths[0]).toContain(document.getElementById("linuxdo-friends-user-menu-overlay-host"));
    expect(paths[0]).toContain(menu);

    document.getElementById("user-menu-button-all-notifications")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(document.getElementById("linuxdo-friends-user-menu-panel")).toBeNull();
    expect(document.getElementById("linuxdo-friends-user-menu-overlay-host")).toBeNull();
    expect(document.querySelector<HTMLElement>(".quick-access-panel")?.style.display).toBe("");
  });

  it("updates the mounted in-page app theme when the page theme syncs", async () => {
    document.documentElement.dataset.theme = "light";
    document.body.innerHTML = `
      <div class="user-menu revamped menu-panel">
        <div class="panel-body">
          <div class="panel-body-contents">
            <div class="menu-tabs-container" role="tablist">
              <div class="top-tabs tabs-list">
                <a id="user-menu-button-all-notifications" class="btn btn-flat btn-icon no-text user-menu-tab active" role="tab" aria-selected="true">native</a>
              </div>
            </div>
            <div class="quick-access-panel">native notifications</div>
          </div>
        </div>
      </div>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { enhanceUserMenu, syncPageTheme } = await import("./contentScript");
    enhanceUserMenu();
    document.getElementById("linuxdo-friends-user-menu-tab")?.click();
    await Promise.resolve();
    await Promise.resolve();
    const menuRoot = document
      .getElementById("linuxdo-friends-user-menu-panel")
      ?.shadowRoot?.querySelector<HTMLElement>(".linuxdo-friends-menu-root");
    const overlayRoot = document
      .getElementById("linuxdo-friends-user-menu-overlay-host")
      ?.shadowRoot?.querySelector<HTMLElement>(".linuxdo-friends-overlay-root");
    expect(menuRoot?.dataset.linuxdoFriendsTheme).toBe("light");
    expect(overlayRoot?.dataset.linuxdoFriendsTheme).toBe("light");

    document.documentElement.dataset.theme = "dark";
    syncPageTheme();

    expect(menuRoot?.dataset.linuxdoFriendsTheme).toBe("dark");
    expect(overlayRoot?.dataset.linuxdoFriendsTheme).toBe("dark");
  });

  it("adapts the friends tab panel to Discourse narrow slide-in user drawers", async () => {
    document.body.innerHTML = `
      <div class="user-menu revamped menu-panel show-avatars slide-in">
        <div class="panel-body">
          <div class="panel-body-contents">
            <div class="menu-tabs-container" role="tablist">
              <div class="top-tabs tabs-list">
                <a id="user-menu-button-all-notifications" class="btn btn-flat btn-icon no-text user-menu-tab active" role="tab" aria-selected="true">native</a>
              </div>
            </div>
            <div class="quick-access-panel">native notifications</div>
          </div>
        </div>
      </div>
    `;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn()
        }
      },
      storage: {
        local: createMockLocalStorage(),
        onChanged: {
          addListener: vi.fn()
        }
      }
    });

    const { enhanceUserMenu } = await import("./contentScript");
    enhanceUserMenu();
    const tab = document.getElementById("linuxdo-friends-user-menu-tab") as HTMLButtonElement | null;

    tab?.click();
    await Promise.resolve();
    await Promise.resolve();

    const menu = document.querySelector<HTMLElement>(".user-menu");
    const panel = document.getElementById("linuxdo-friends-user-menu-panel");
    const pageStyle = document.getElementById("linuxdo-friends-page-style")?.textContent ?? "";
    expect(menu?.className).toContain("linuxdo-friends-user-menu-active");
    expect(menu?.className).toContain("linuxdo-friends-user-menu-drawer");
    expect(panel?.previousElementSibling?.className).toContain("menu-tabs-container");
    expect(pageStyle).toContain(".user-menu.linuxdo-friends-user-menu-active.linuxdo-friends-user-menu-drawer #linuxdo-friends-user-menu-panel");
    expect(pageStyle).toContain("width: calc(100% - 46px)");
  });

  it("extracts the current account without requesting following users", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ topic_list: { topics: [] } }), {
          status: 200,
          headers: { "x-discourse-username": "LaFish" }
        })
      )
    );

    await import("./contentScript");
    expect(listener).toBeTruthy();
    const response = await new Promise((resolve) => {
      listener?.({ type: "linuxdoFriends.extractCurrentAccount" }, {}, resolve);
    });

    expect(response).toMatchObject({ ok: true, username: "lafish", requestCount: 1 });
    expect((response as { requestAttemptedAts?: string[] }).requestAttemptedAts).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/latest.json", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("extracts following users through same-origin page requests", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ topic_list: { topics: [] } }), {
            status: 200,
            headers: { "x-discourse-username": "LaFish" }
          })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([{ username: "Neil", name: "Neil", avatar_template: "/user_avatar/linux.do/neil/{size}/1.png" }]),
            { status: 200 }
          )
        )
    );

    await import("./contentScript");
    expect(listener).toBeTruthy();
    const response = await new Promise((resolve) => {
      listener?.({ type: "linuxdoFriends.extractFollowing" }, {}, resolve);
    });

    expect(response).toMatchObject({
      ok: true,
      username: "lafish",
      requestCount: 2,
      users: [
        {
          username: "Neil",
          name: "Neil",
          avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png"
        }
      ]
    });
    expect((response as { requestAttemptedAts?: string[] }).requestAttemptedAts).toHaveLength(2);
    expect(fetch).toHaveBeenNthCalledWith(1, "/latest.json", expect.objectContaining({ credentials: "same-origin" }));
    expect(fetch).toHaveBeenNthCalledWith(2, "/u/lafish/follow/following.json", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("extracts a user profile through a same-origin page request", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    const profilePayload = {
      user: {
        username: "Misaka7369",
        name: "御坂",
        avatar_template: "/user_avatar/linux.do/misaka7369/{size}/1.png",
        last_posted_at: "2026-06-28T00:10:00.000Z",
        last_seen_at: "2026-06-28T00:12:00.000Z"
      }
    };
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(profilePayload), { status: 200 })));

    await import("./contentScript");
    const response = await new Promise((resolve) => {
      listener?.({ type: "linuxdoFriends.extractProfile", username: "Misaka7369" }, {}, resolve);
    });

    expect(response).toMatchObject({
      ok: true,
      requestCount: 1,
      profile: {
        username: "misaka7369",
        name: "御坂",
        avatarUrl: "https://linux.do/user_avatar/linux.do/misaka7369/48/1.png",
        lastPostedAt: "2026-06-28T00:10:00.000Z",
        lastSeenAt: "2026-06-28T00:12:00.000Z"
      }
    });
    expect((response as { requestAttemptedAts?: string[] }).requestAttemptedAts).toHaveLength(1);
    expect(fetch).toHaveBeenCalledWith("/u/misaka7369.json", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("keeps page profile extraction aligned with the direct profile parser", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    const profilePayload = {
      user: {
        username: "Misaka7369",
        name: "御坂",
        avatar_template: "/user_avatar/linux.do/misaka7369/{size}/1.png",
        last_posted_at: "2026-06-28T00:10:00.000Z",
        last_seen_at: "2026-06-28T00:12:00.000Z"
      }
    };
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(profilePayload), { status: 200 })));

    await import("./contentScript");
    const response = await new Promise<{ ok: true; profile: ReturnType<typeof extractFriendProfile> }>((resolve) => {
      listener?.({ type: "linuxdoFriends.extractProfile", username: "Misaka7369" }, {}, (value: unknown) => {
        resolve(value as { ok: true; profile: ReturnType<typeof extractFriendProfile> });
      });
    });
    const direct = extractFriendProfile(profilePayload);

    expect(response.ok).toBe(true);
    expect({ ...response.profile, refreshedAt: "stable" }).toEqual({ ...direct, refreshedAt: "stable" });
  });

  it("extracts avatars as data URLs through same-origin page requests", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "image/png" }),
          blob: async () => new Blob(["abc"], { type: "image/png" })
        } as Response
      )
    );
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1, height: 1, close: vi.fn() })));

    await import("./contentScript");
    const response = await new Promise((resolve) => {
      listener?.(
        {
          type: "linuxdoFriends.extractAvatar",
          requestId: "avatar-1",
          username: "Neil",
          avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png"
        },
        {},
        resolve
      );
    });

    expect(response).toMatchObject({
      ok: true,
      requestId: "avatar-1",
      username: "neil",
      sourceUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png",
      contentType: "image/png",
      byteLength: 3,
      requestCount: 1
    });
    expect((response as { dataUrl?: string }).dataUrl).toMatch(/^data:image\/png;base64,/);
    expect((response as { requestAttemptedAts?: string[] }).requestAttemptedAts).toHaveLength(1);
    expect(fetch).toHaveBeenCalledWith("/user_avatar/linux.do/neil/48/1.png", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("cancels an in-flight avatar extraction request", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal("fetch", vi.fn((_url, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("AbortError", "AbortError")), { once: true });
    })));

    await import("./contentScript");
    const pending = new Promise((resolve) => {
      listener?.(
        {
          type: "linuxdoFriends.extractAvatar",
          requestId: "avatar-cancel",
          username: "Neil",
          avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png"
        },
        {},
        resolve
      );
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const cancel = await new Promise((resolve) => {
      listener?.({ type: "linuxdoFriends.cancelAvatarRequest", requestId: "avatar-cancel" }, {}, resolve);
    });

    expect(cancel).toMatchObject({ ok: true, requestId: "avatar-cancel", cancelled: true });
    expect(await pending).toMatchObject({ ok: false, requestId: "avatar-cancel", cancellationSupported: true });
  });

  it.each([
    "fetch never resolves",
    "response body never finishes",
    "FileReader conversion never finishes"
  ] as const)("times out avatar extraction after 30 seconds when %s", async (caseName) => {
    vi.useFakeTimers();
    const listener = await setupAvatarExtractionListener();
    const aborts: AbortSignal[] = [];
    const fileReaderAborts = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1, height: 1, close: vi.fn() })));
    if (caseName === "fetch never resolves") {
      vi.stubGlobal("fetch", vi.fn((_url, init?: RequestInit) => new Promise((_resolve, reject) => {
        if (init?.signal) aborts.push(init.signal);
        init?.signal?.addEventListener("abort", () => reject(new DOMException("AbortError", "AbortError")), { once: true });
      })));
    } else if (caseName === "response body never finishes") {
      vi.stubGlobal("fetch", vi.fn((_url, init?: RequestInit) => {
        if (init?.signal) aborts.push(init.signal);
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([97, 98, 99]));
          }
        });
        return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "image/png" } }));
      }));
    } else {
      class HangingFileReader extends EventTarget {
        result: string | ArrayBuffer | null = null;
        error: DOMException | null = null;
        readAsDataURL() {}
        abort() { fileReaderAborts(); this.dispatchEvent(new Event("abort")); }
      }
      vi.stubGlobal("FileReader", HangingFileReader);
      vi.stubGlobal("fetch", vi.fn((_url, init?: RequestInit) => {
        if (init?.signal) aborts.push(init.signal);
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "image/png" }),
          blob: async () => new Blob(["abc"], { type: "image/png" })
        } as Response);
      }));
    }

    const pending = new Promise((resolve) => {
      listener(
        {
          type: "linuxdoFriends.extractAvatar",
          requestId: `avatar-timeout-${caseName}`,
          username: "Neil",
          avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png"
        },
        {},
        resolve
      );
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(aborts[0]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(pending).resolves.toMatchObject({
      ok: false,
      requestId: `avatar-timeout-${caseName}`,
      reason: "timeout",
      error: "头像请求超过 30 秒未完成。",
      cancellationSupported: true
    });
    expect(aborts[0]?.aborted).toBe(true);
    if (caseName === "FileReader conversion never finishes") expect(fileReaderAborts).toHaveBeenCalledTimes(1);
    const lateCancel = await new Promise((resolve) => {
      listener({ type: "linuxdoFriends.cancelAvatarRequest", requestId: `avatar-timeout-${caseName}` }, {}, resolve);
    });
    expect(lateCancel).toMatchObject({ ok: true, requestId: `avatar-timeout-${caseName}`, cancelled: false });
    vi.useRealTimers();
  });

  it("rejects avatar extraction for non-linux.do image URLs", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal("fetch", vi.fn());

    await import("./contentScript");
    const response = await new Promise((resolve) => {
      listener?.(
        {
          type: "linuxdoFriends.extractAvatar",
          username: "Neil",
          avatarUrl: "https://example.com/avatar.png"
        },
        {},
        resolve
      );
    });

    expect(response).toMatchObject({ ok: false, reason: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("extracts friend activity through same-origin page requests", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              user_actions: []
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              user_actions: [
                {
                  id: 42,
                  action_type: 5,
                  topic_title: "一个近况",
                  created_at: "2026-06-27T00:00:02.000Z",
                  topic_id: 99,
                  post_id: 42,
                  post_url: "/t/example/42/1",
                  acting_username: "Misaka7369"
                }
              ]
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              boosts: [
                {
                  id: 43,
                  created_at: "2026-06-27T00:00:01.000Z",
                  user: { username: "Misaka7369" },
                  post: { topic_title: "一个 boost", id: 43 }
                }
              ]
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([
              {
                id: 44,
                created_at: "2026-06-27T00:00:00.000Z",
                user: { username: "Misaka7369" },
                post: { topic_title: "一个 reaction", id: 44 },
                reaction: { reaction_value: "hugs" }
              }
            ]),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              user_actions: [
                {
                  id: 45,
                  action_type: 1,
                  topic_title: "一个 like",
                  created_at: "2026-06-26T23:59:59.000Z",
                  topic_id: 99,
                  post_id: 45,
                  username: "PostAuthor",
                  name: "Poster"
                }
              ]
            }),
            { status: 200 }
          )
        )
    );

    await import("./contentScript");
    expect(listener).toBeTruthy();
    const response = await new Promise((resolve) => {
      listener?.({ type: "linuxdoFriends.extractActivity", username: "Misaka7369" }, {}, resolve);
    });

    expect(response).toMatchObject({
      ok: true,
      requestCount: 5,
      activity: {
        username: "misaka7369",
        items: [
          {
            id: "user_action:misaka7369:5:99:42",
            username: "misaka7369",
            kind: "reply",
            title: "一个近况",
            url: "/t/example/42/1"
          },
          { id: "boost:43", kind: "boost", title: "一个 boost" },
          { id: "reaction:44", kind: "reaction", reactionValue: "hugs" },
          {
            id: "user_action:misaka7369:1:99:45",
            username: "misaka7369",
            actorUsername: "misaka7369",
            targetUsername: "postauthor",
            targetName: "Poster",
            kind: "like",
            title: "一个 like"
          }
        ]
      }
    });
    expect((response as { requestAttemptedAts?: string[] }).requestAttemptedAts).toHaveLength(5);
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      "/user_actions.json?offset=0&username=misaka7369&filter=4",
      expect.objectContaining({ credentials: "same-origin" })
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      "/user_actions.json?offset=0&username=misaka7369&filter=5",
      expect.objectContaining({ credentials: "same-origin" })
    );
    expect(fetch).toHaveBeenNthCalledWith(
      3,
      "/discourse-boosts/users/misaka7369/boosts-given.json",
      expect.objectContaining({ credentials: "same-origin" })
    );
    expect(fetch).toHaveBeenNthCalledWith(
      4,
      "/discourse-reactions/posts/reactions.json?username=misaka7369",
      expect.objectContaining({ credentials: "same-origin" })
    );
    expect(fetch).toHaveBeenNthCalledWith(
      5,
      "/user_actions.json?offset=0&username=misaka7369&filter=1",
      expect.objectContaining({ credentials: "same-origin" })
    );
  });

  it.each([
    ["topic", "/user_actions.json?offset=0&username=misaka7369&filter=4"],
    ["reply", "/user_actions.json?offset=0&username=misaka7369&filter=5"],
    ["boost", "/discourse-boosts/users/misaka7369/boosts-given.json"],
    ["reaction", "/discourse-reactions/posts/reactions.json?username=misaka7369"],
    ["like", "/user_actions.json?offset=0&username=misaka7369&filter=1"]
  ] as const)("extracts only the scoped %s activity endpoint", async (kind, expectedPath) => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    const payload =
      kind === "boost"
        ? { boosts: [{ id: 1, user: { username: "Misaka7369" }, post: { topic_title: "boost" } }] }
        : kind === "reaction"
          ? [{ id: 1, user: { username: "Misaka7369" }, post: { topic_title: "reaction" }, reaction: { reaction_value: "hugs" } }]
          : { user_actions: [{ action_type: kind === "topic" ? 4 : kind === "like" ? 1 : 5, topic_id: 1, title: kind, acting_username: "Misaka7369" }] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 })));

    await import("./contentScript");
    const response = await new Promise<{ ok: true; activity: ReturnType<typeof normalizeFriendActivity> }>((resolve) => {
      listener?.({ type: "linuxdoFriends.extractActivity", username: "Misaka7369", kind }, {}, (value: unknown) => {
        resolve(value as { ok: true; activity: ReturnType<typeof normalizeFriendActivity> });
      });
    });

    expect(response.ok).toBe(true);
    expect((response as { requestCount?: number }).requestCount).toBe(1);
    expect(response.activity.items).toHaveLength(1);
    expect(response.activity.items[0].kind).toBe(kind);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expectedPath, expect.objectContaining({ credentials: "same-origin" }));
  });

  it("executes the activity step planned by the background page", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ boosts: [{ id: 1, user: { username: "Misaka7369" }, post: { topic_title: "boost" } }] }), { status: 200 })
      )
    );

    await import("./contentScript");
    const response = await new Promise<{ ok: true; activity: ReturnType<typeof normalizeFriendActivity> }>((resolve) => {
      listener?.(
        {
          type: "linuxdoFriends.extractActivity",
          username: "Misaka7369",
          step: { kind: "boost", path: "/discourse-boosts/users/misaka7369/boosts-given.json" }
        },
        {},
        (value: unknown) => resolve(value as { ok: true; activity: ReturnType<typeof normalizeFriendActivity> })
      );
    });

    expect(response.ok).toBe(true);
    expect((response as { requestCount?: number }).requestCount).toBe(1);
    expect(response.activity.items[0].kind).toBe("boost");
    expect(fetch).toHaveBeenCalledWith("/discourse-boosts/users/misaka7369/boosts-given.json", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("cancels a pending page activity request and ignores a late body without requesting the next type", async () => {
    const send = await activityMessageHarness();
    let completeBody!: (body: string) => void;
    const response = new Response("{}");
    vi.spyOn(response, "text").mockImplementation(() => new Promise<string>((resolve) => { completeBody = resolve; }));
    const fetchMock = vi.fn(async () => response);
    vi.stubGlobal("fetch", fetchMock);
    const task = send({ type: "linuxdoFriends.extractActivity", username: "neil", requestId: "page-pending" });
    await vi.waitFor(() => expect(response.text).toHaveBeenCalled());
    expect(await send({ type: "linuxdoFriends.cancelActivityRequest", requestId: "page-pending" })).toEqual({ ok: true, requestId: "page-pending", cancelled: true });
    expect(await task).toMatchObject({ ok: false, reason: "cancelled", requestCount: 1, requestId: "page-pending", cancellationSupported: true });
    expect((fetchMock.mock.calls as unknown as Array<[string, RequestInit]>)[0][1].signal?.aborted).toBe(true);
    completeBody(JSON.stringify({ user_actions: [] }));
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retains cancellation delivered before a page request arrives", async () => {
    const send = await activityMessageHarness();
    vi.stubGlobal("fetch", vi.fn());
    await send({ type: "linuxdoFriends.cancelActivityRequest", requestId: "early-stop" });
    expect(await send({ type: "linuxdoFriends.extractActivity", username: "neil", requestId: "early-stop" })).toMatchObject({
      ok: false, reason: "cancelled", requestCount: 0, cancellationSupported: true
    });
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ user_actions: [] }))));
    expect(await send({ type: "linuxdoFriends.extractActivity", username: "neil", kind: "reply", requestId: "new-run" })).toMatchObject({
      ok: true, requestCount: 1, cancellationSupported: true
    });
  });

  it("times out page activity body reads after 30 seconds and reports the attempted request", async () => {
    const send = await activityMessageHarness();
    vi.useFakeTimers();
    const response = new Response("{}");
    vi.spyOn(response, "text").mockImplementation(() => new Promise(() => undefined));
    vi.stubGlobal("fetch", vi.fn(async () => response));
    const task = send({ type: "linuxdoFriends.extractActivity", username: "neil", requestId: "timeout" });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await task).toMatchObject({ ok: false, reason: "timeout", requestCount: 1, cancellationSupported: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects activity step paths that are not relative linux.do json paths", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal("fetch", vi.fn());

    await import("./contentScript");
    expect(listener).toBeTruthy();
    const handleMessage = listener as unknown as (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean;
    const accepted = handleMessage(
      {
        type: "linuxdoFriends.extractActivity",
        username: "Misaka7369",
        step: { kind: "boost", path: "https://example.com/boosts-given.json" }
      },
      {},
      () => undefined
    );

    expect(accepted).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps page extraction semantics aligned with the direct normalization path", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    const userActionsPayload = {
      user_actions: [
        {
          action_type: 4,
          topic_id: 99,
          post_number: 1,
          created_at: "2026-06-27T00:00:03.000Z",
          acting_username: "Misaka7369",
          acting_name: "星",
          acting_avatar_template: "/user_avatar/linux.do/misaka7369/{size}/1.png",
          title: '一个主题 <img alt=":+1:">',
          excerpt: '<p>hello&nbsp;topic <img class="emoji" title="&#58;中文_表情&#58;"></p>'
        }
      ]
    };
    const replyPayload = { user_actions: [{ action_type: 5, title: "回复主题", topic_id: 99, post_id: 102, excerpt: '<img alt=":hugs:"><img alt=":+1:">' }] };
    const likePayload = { user_actions: [{ action_type: 1, title: '点赞<img alt=":heart:">', topic_id: 99, post_id: 103, excerpt: '<img alt="ordinary photo"><img alt=":hugs:">' }] };
    const boostsPayload = {
      boosts: [
        {
          id: 43,
          cooked: '<p><img alt=":hugs:"></p>',
          created_at: "2026-06-27T00:00:02.000Z",
          user: { username: "Misaka7369", name: "星", avatar_template: "/user_avatar/linux.do/misaka7369/{size}/1.png" },
          post: { topic_title: '一个 boost <img alt=":heart:">', id: 43, username: "lafish", excerpt: '<strong>boosted</strong><img class="emoji" alt="hugs">' }
        }
      ]
    };
    const reactionsPayload = [
      {
        id: 44,
        created_at: "2026-06-27T00:00:01.000Z",
        user: { username: "Misaka7369", name: "星", avatar_template: "/user_avatar/linux.do/misaka7369/{size}/1.png" },
        post: { topic: { fancy_title: '一个 reaction <img alt=":heart:">' }, id: 44, username: "lafish", excerpt: '<img alt=":hugs:">' },
        reaction: { reaction_value: "hugs" }
      }
    ];
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify(userActionsPayload), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(replyPayload), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(boostsPayload), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(reactionsPayload), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(likePayload), { status: 200 }))
    );

    await import("./contentScript");
    const response = await new Promise<{ ok: true; activity: ReturnType<typeof normalizeFriendActivity> }>((resolve) => {
      listener?.({ type: "linuxdoFriends.extractActivity", username: "Misaka7369" }, {}, (value: unknown) => {
        resolve(value as { ok: true; activity: ReturnType<typeof normalizeFriendActivity> });
      });
    });
    const direct = normalizeFriendActivity("Misaka7369", {
      userActions: [...extractUserActions(userActionsPayload), ...extractUserActions(replyPayload), ...extractUserActions(likePayload)],
      boosts: extractBoosts(boostsPayload),
      reactions: extractReactions(reactionsPayload)
    });

    expect(response.ok).toBe(true);
    expect(response.activity.items).toEqual(direct.items);
    expect(response.activity.lastPostAt).toEqual(direct.lastPostAt);
    expect(response.activity.coarseStatus).toEqual(direct.coarseStatus);
    expect(new Set(response.activity.items.map((item) => item.kind))).toEqual(new Set(["topic", "reply", "like", "boost", "reaction"]));
    expect(response.activity.items.every((item) => Boolean(item.displayText))).toBe(true);
    expect(response.activity.items.find((item) => item.kind === "boost")).toMatchObject({ boostText: undefined, displayText: { boostText: ":hugs:" } });
  });

  it("accepts user activity JSON whose excerpt quotes a Cloudflare challenge page", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    const payload = {
      user_actions: [
        {
          action_type: 4,
          topic_id: 2761192,
          acting_username: "lafish",
          title: "LDC 的分发接口似乎套了人机验证，可用性降级",
          excerpt:
            "我的后端服务调用分发接口，会触发人机验证，可能是近期出现的。 \n接入的是 “易支付兼容接口”，响应结果： \n{\n  &quot;httpStatus&quot;: 403,\n  &quot;body&quot;: &quot;&lt;html dir=\\&quot;ltr\\&quot;&gt;\\n&lt;head&gt;\\n    &lt;title&gt;Just a moment...&lt;/title&gt;\\n    &lt;meta http-equiv=\\&quot;Content-Type\\&quot; content=\\&quot;text/html; charset=utf-8\\&quot;&gt;\\n    &lt;meta name=\\&quot;viewport\\&quot; content=\\&quot;width=device-width, initial-scal&hellip;"
        }
      ]
    };
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: { addListener: vi.fn((callback) => { listener = callback; }) }
      },
      storage: { onChanged: { addListener: vi.fn() } }
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } })));

    await import("./contentScript");
    const response = await new Promise<{ ok: true; activity: ReturnType<typeof normalizeFriendActivity> }>((resolve) => {
      listener?.({ type: "linuxdoFriends.extractActivity", username: "lafish", kind: "topic" }, {}, (value: unknown) => {
        resolve(value as { ok: true; activity: ReturnType<typeof normalizeFriendActivity> });
      });
    });

    expect(response.ok).toBe(true);
    expect(response.activity.items).toHaveLength(1);
    expect(response.activity.items[0]).toMatchObject({ kind: "topic", title: "LDC 的分发接口似乎套了人机验证，可用性降级" });
  });

  it("stops activity extraction when any endpoint returns a challenge", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ user_actions: [] }), { status: 200 }))
        .mockResolvedValueOnce(challengeResponse())
    );

    await import("./contentScript");
    const response = await new Promise((resolve) => {
      listener?.({ type: "linuxdoFriends.extractActivity", username: "Misaka7369" }, {}, resolve);
    });

    expect(response).toMatchObject({ ok: false, reason: "challenge" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("stops profile extraction when the profile endpoint returns a challenge", async () => {
    let listener: ((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean) | null = null;
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
        onMessage: {
          addListener: vi.fn((callback) => {
            listener = callback;
          })
        }
      },
      storage: {
        onChanged: {
          addListener: vi.fn()
        }
      }
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(challengeResponse()));

    await import("./contentScript");
    const response = await new Promise((resolve) => {
      listener?.({ type: "linuxdoFriends.extractProfile", username: "Misaka7369" }, {}, resolve);
    });

    expect(response).toMatchObject({ ok: false, reason: "challenge" });
    expect(fetch).toHaveBeenCalledWith("/u/misaka7369.json", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("navigates linux.do activity links through an in-site click before falling back to assign", async () => {
    const clickLink = vi.fn();
    const assign = vi.fn();
    const { navigateInPage } = await import("./contentScript");

    const response = await navigateInPage("https://linux.do/t/topic/1/2", {
      currentHref: () => "https://linux.do/latest",
      clickLink,
      assign,
      delay: async () => undefined
    });

    expect(response).toEqual({ ok: true, url: "https://linux.do/t/topic/1/2" });
    expect(clickLink).toHaveBeenCalledWith("/t/topic/1/2");
    expect(assign).toHaveBeenCalledWith("https://linux.do/t/topic/1/2");
  });

  it("does not fall back to assign when the in-site click changes location", async () => {
    const clickLink = vi.fn();
    const assign = vi.fn();
    const { navigateInPage } = await import("./contentScript");

    const response = await navigateInPage("/t/topic/1/2", {
      currentHref: vi.fn().mockReturnValueOnce("https://linux.do/latest").mockReturnValueOnce("https://linux.do/t/topic/1/2"),
      clickLink,
      assign,
      delay: async () => undefined
    });

    expect(response).toEqual({ ok: true, url: "https://linux.do/t/topic/1/2" });
    expect(clickLink).toHaveBeenCalledWith("/t/topic/1/2");
    expect(assign).not.toHaveBeenCalled();
  });

  it("rejects in-page navigation outside linux.do", async () => {
    const { navigateInPage } = await import("./contentScript");

    await expect(navigateInPage("https://example.com/t/topic/1")).resolves.toMatchObject({ ok: false, reason: "unavailable" });
  });
});

function createMockLocalStorage() {
  const store = new Map<string, unknown>();
  return {
    async get(key: string) {
      return { [key]: store.get(key) };
    },
    async set(values: Record<string, unknown>) {
      for (const [key, value] of Object.entries(values)) {
        store.set(key, value);
      }
    }
  };
}

function challengeResponse(status = 429): Response {
  return new Response("<!doctype html><html><head><title>Just a moment...</title></head><body><span id='challenge-error-text'>Enable JavaScript and cookies to continue</span></body></html>", {
    status,
    headers: { "content-type": "text/html; charset=UTF-8" }
  });
}

async function waitForFriendMark(selector: string) {
  for (let index = 0; index < 20; index += 1) {
    await flushContentScriptAsyncWork();
    await vi.advanceTimersByTimeAsync(100);
    if (document.querySelector(selector)?.querySelector(".linuxdo-friends-name-mark")) return;
  }
  throw new Error(`Friend mark not found: ${selector}`);
}

async function waitForNotePreview(text: string) {
  await vi.waitFor(() => expect(friendNotePreviewText()).toBe(text));
}

async function flushContentScriptAsyncWork() {
  await Promise.resolve();
  await Promise.resolve();
}

function isHeartbeatMessage(value: unknown): boolean {
  return typeof value === "object" && value != null && (value as { type?: unknown }).type === "linuxdoFriends.pageHeartbeat";
}

function heartbeatMessages(sendMessage: ReturnType<typeof vi.fn>): unknown[] {
  return sendMessage.mock.calls.map(([message]) => message).filter(isHeartbeatMessage);
}

function isGetPageScriptStatusMessage(value: unknown): boolean {
  return typeof value === "object" && value != null && (value as { type?: unknown }).type === "getPageScriptStatus";
}

function isGetStateMessage(value: unknown): boolean {
  return typeof value === "object" && value != null && (value as { type?: unknown }).type === "getState";
}

function isAddFriendFromKnownUserMessage(value: unknown): boolean {
  return typeof value === "object" && value != null && (value as { type?: unknown }).type === "addFriendFromKnownUser";
}

function isRemoveFriendMessage(value: unknown): boolean {
  return typeof value === "object" && value != null && (value as { type?: unknown }).type === "removeFriend";
}

function isUpdateFriendMessage(value: unknown): boolean {
  return typeof value === "object" && value != null && (value as { type?: unknown }).type === "updateFriend";
}

async function waitForFriendNoteDialog() {
  for (let index = 0; index < 20; index += 1) {
    await flushContentScriptAsyncWork();
    const host = document.getElementById("linuxdo-friends-note-dialog");
    const dialog = host?.shadowRoot?.querySelector<HTMLElement>('[data-testid="friend-note-dialog"]');
    if (dialog) return dialog;
  }
  throw new Error("Friend note dialog not found");
}

function friendNoteRowHost(selector = ".linuxdo-friends-note-row") {
  return document.querySelector<HTMLElement>(selector);
}

function friendNotePreviewRoot(selector = ".linuxdo-friends-note-row") {
  return friendNoteRowHost(selector)?.shadowRoot?.querySelector<HTMLElement>(".linuxdo-friends-note-row-root") ?? null;
}

function friendNotePreviewElement(selector = ".linuxdo-friends-note-row") {
  return friendNoteRowHost(selector)?.shadowRoot?.querySelector<HTMLElement>(".mock-note-preview") ?? null;
}

function friendNotePreviewText(selector = ".linuxdo-friends-note-row") {
  return friendNotePreviewElement(selector)?.textContent ?? "";
}

function friendNotePreviewStyleElement(selector = ".linuxdo-friends-note-row") {
  return friendNoteRowHost(selector)?.shadowRoot?.querySelector("style") ?? null;
}

function friendNoteEditButton(selector = ".linuxdo-friends-note-row") {
  return friendNoteRowHost(selector)?.shadowRoot?.querySelector<HTMLButtonElement>(".friend-note-edit-button") ?? null;
}

async function waitForFriendNoteEditButton(selector = ".linuxdo-friends-note-row") {
  await vi.waitFor(() => expect(friendNoteEditButton(selector)).not.toBeNull());
  return friendNoteEditButton(selector);
}

function friendNotePlaceholder(selector = ".linuxdo-friends-note-row") {
  return friendNoteRowHost(selector)?.shadowRoot?.querySelector<HTMLButtonElement>(".friend-note-placeholder") ?? null;
}

function topicPostFixture(id: string, username: string, displayName: string) {
  return `<article class="topic-post" id="${id}">${topicPostMetaFixture(username, displayName).outerHTML}</article>`;
}

function topicPostMetaFixture(username: string, displayName: string) {
  const metadata = document.createElement("div");
  metadata.className = "topic-meta-data";
  metadata.innerHTML = `
    <div class="names trigger-user-card">
      <span class="full-name"><a href="/u/${username}" data-user-card="${username}">${displayName}</a></span>
      <span class="username"><a href="/u/${username}" data-user-card="${username}">@${username}</a></span>
    </div>
  `;
  return metadata;
}

function postFriendNotePreview(host: HTMLElement) {
  return host.shadowRoot?.querySelector<HTMLElement>(".mock-note-preview") ?? null;
}

function postFriendNoteTexts() {
  return Array.from(document.querySelectorAll<HTMLElement>(".linuxdo-friends-post-note")).map(
    (host) => postFriendNotePreview(host)?.textContent ?? ""
  );
}

async function setupAvatarExtractionListener() {
  let listener!: (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean;
  vi.stubGlobal("chrome", {
    runtime: {
      sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
      onMessage: {
        addListener: vi.fn((callback) => {
          listener = callback;
        })
      }
    },
    storage: {
      onChanged: {
        addListener: vi.fn()
      }
    }
  });
  await import("./contentScript");
  return listener;
}

async function activityMessageHarness() {
  let listener!: (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean;
  vi.stubGlobal("chrome", {
    runtime: {
      sendMessage: vi.fn(async () => ({ ok: true, data: defaultAppState })),
      onMessage: { addListener: vi.fn((callback) => { listener = callback; }) }
    },
    storage: { onChanged: { addListener: vi.fn() } }
  });
  await import("./contentScript");
  return (message: unknown) => new Promise<unknown>((resolve, reject) => {
    if (!listener(message, {}, resolve)) reject(new Error("Message not accepted"));
  });
}
