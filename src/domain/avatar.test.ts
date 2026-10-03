import { describe, expect, it } from "vitest";
import { defaultAppState } from "./defaultState";
import { addFriendFromProfile, upsertFollowedUser } from "./friends";
import {
  avatarSourceForUsername,
  avatarTargets,
  isDownloadableAvatarUrl,
  isUsableAvatarCacheEntry,
  normalizeAvatarUrl
} from "./avatar";
import type { AvatarCacheEntry } from "../shared/types";

describe("avatar domain helpers", () => {
  it("normalizes avatar URLs without dropping query parameters", () => {
    expect(normalizeAvatarUrl("/user_avatar/linux.do/neil/48/1.png?v=2")).toBe("https://linux.do/user_avatar/linux.do/neil/48/1.png?v=2");
    expect(normalizeAvatarUrl(" https://linux.do/user_avatar/linux.do/neil/48/1.png?v=1&x=2 ")).toBe("https://linux.do/user_avatar/linux.do/neil/48/1.png?v=1&x=2");
    expect(normalizeAvatarUrl("not-a-url-path")).toBeUndefined();
    expect(isDownloadableAvatarUrl("https://linux.do/user_avatar/linux.do/neil/48/1.png?v=2")).toBe(true);
    expect(isDownloadableAvatarUrl("https://linux.do/letter_avatar/neil/48/1.png")).toBe(true);
    expect(isDownloadableAvatarUrl("https://linux.do/uploads/avatar.png")).toBe(false);
    expect(isDownloadableAvatarUrl("http://linux.do/user_avatar/linux.do/neil/48/1.png")).toBe(false);
  });

  it("chooses the newest profile or followed avatar and keeps activity avatars as fallback only", () => {
    const followedNewer = upsertFollowedUser(
      addFriendFromProfile(defaultAppState, {
        username: "Neil",
        avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/profile.png?v=1",
        refreshedAt: "2026-06-28T00:00:00.000Z"
      }),
      {
        username: "Neil",
        avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/followed.png?v=2",
        source: "sync",
        name: "Neil"
      }
    );
    const followedStamped = {
      ...followedNewer,
      followedUsers: {
        ...followedNewer.followedUsers,
        neil: { ...followedNewer.followedUsers.neil, updatedAt: "2026-06-29T00:00:00.000Z" }
      }
    };
    expect(avatarSourceForUsername(followedStamped, "Neil", "https://linux.do/user_avatar/linux.do/neil/48/activity.png")).toContain("followed.png?v=2");

    const profileTied = {
      ...followedStamped,
      friendProfiles: {
        ...followedStamped.friendProfiles,
        neil: { ...followedStamped.friendProfiles.neil, refreshedAt: "2026-06-29T00:00:00.000Z" }
      }
    };
    expect(avatarSourceForUsername(profileTied, "Neil")).toContain("profile.png?v=1");
    expect(avatarSourceForUsername(defaultAppState, "Neil", "/letter_avatar/neil/48/1.png")).toBe("https://linux.do/letter_avatar/neil/48/1.png");
  });

  it("validates usable cache entries synchronously", () => {
    const entry: AvatarCacheEntry = {
      username: "neil",
      sourceUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png",
      dataUrl: "data:image/png;base64,YWJj",
      contentType: "image/png",
      byteLength: 3,
      updatedAt: "2026-06-28T00:00:00.000Z"
    };
    expect(isUsableAvatarCacheEntry(entry)).toBe(true);
    expect(isUsableAvatarCacheEntry({ ...entry, sourceUrl: `${entry.sourceUrl}?old=1`, byteLength: 4 })).toBe(false);
    expect(isUsableAvatarCacheEntry({ ...entry, contentType: "text/html", dataUrl: "data:text/html;base64,YWJj" })).toBe(false);
    expect(isUsableAvatarCacheEntry({ ...entry, byteLength: 96_001 })).toBe(false);
    expect(isUsableAvatarCacheEntry({ username: "neil", dataUrl: entry.dataUrl } as unknown as AvatarCacheEntry)).toBe(false);
    expect(isUsableAvatarCacheEntry({ ...entry, dataUrl: "data:image/png;base64,abc" })).toBe(false);
    expect(isUsableAvatarCacheEntry({ ...entry, dataUrl: "data:image/png;base64,YWJj====" })).toBe(false);
  });

  it("returns every known avatar target without the old twenty item cap", () => {
    let state = defaultAppState;
    for (let index = 0; index < 25; index += 1) {
      state = addFriendFromProfile(state, {
        username: `user${index}`,
        avatarUrl: `https://linux.do/user_avatar/linux.do/user${index}/48/1.png`,
        refreshedAt: "2026-06-28T00:00:00.000Z"
      });
    }
    expect(avatarTargets(state)).toHaveLength(25);
    expect(avatarTargets(state, ["User1", "@user1", "user2"]).map((target) => target.username)).toEqual(["user1", "user2"]);
  });

  it("filters non-downloadable sources before the UI or queue asks for caching", () => {
    const state = addFriendFromProfile(defaultAppState, {
      username: "Neil",
      avatarUrl: "https://linux.do/avatar.png",
      refreshedAt: "2026-06-28T00:00:00.000Z"
    });
    expect(avatarTargets(state)).toEqual([]);
  });
});
