import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UserIdentityRow } from "./UserIdentityRow";

describe("UserIdentityRow avatars", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.replaceChildren();
  });

  it("renders only cached data avatars and falls back for remote sources", async () => {
    await act(async () => root.render(<UserIdentityRow identity={{ username: "neil", primary: "Neil", secondary: "@neil", avatarUrl: "https://linux.do/user_avatar/linux.do/neil/48/1.png" }} />));
    expect(host.querySelector("img.avatar")).toBeNull();
    expect(host.querySelector(".avatar-fallback")?.textContent).toBe("N");

    await act(async () => root.render(<UserIdentityRow identity={{ username: "neil", primary: "Neil", secondary: "@neil", avatarUrl: "data:image/png;base64,YWJj" }} />));
    expect(host.querySelector<HTMLImageElement>("img.avatar")?.src).toBe("data:image/png;base64,YWJj");
  });
});
