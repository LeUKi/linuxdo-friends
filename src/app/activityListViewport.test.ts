import { describe, expect, it } from "vitest";
import { createVirtualActivityListController, type ActivityListItemSnapshot } from "./activityListViewport";

interface Row {
  id: string;
  waterline?: boolean;
}

const rows = (ids: string[]): Row[] => ids.map((id) => ({ id }));
const key = (row: Row) => row.id;
const anchor = (row: Row) => !row.waterline;
const virtualItems = (ids: string[], size = 40): ActivityListItemSnapshot<string>[] =>
  ids.map((id, index) => ({ key: id, index, start: index * (size + 8), size, end: index * (size + 8) + size }));

describe("activity list viewport controller", () => {
  it("keeps the last positive measured height when a hidden row reports zero", () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 80 });
    expect(controller.measure("a", 124)).toBe(124);
    expect(controller.measure("a", 0)).toBe(124);
    expect(controller.measure("b", 0)).toBe(80);
  });

  it("does not overwrite the saved anchor while inactive", () => {
    const controller = createVirtualActivityListController<string>();
    const items = rows(["a", "b", "c"]);
    controller.takeSnapshot({
      items,
      getItemKey: key,
      virtualItems: virtualItems(["a", "b", "c"]),
      scrollOffset: 44,
      stickyHeight: 0,
      width: 320
    });
    expect(controller.snapshot?.key).toBe("b");
    controller.setActive(false);
    controller.takeSnapshot({
      items,
      getItemKey: key,
      virtualItems: virtualItems(["a", "b", "c"]),
      scrollOffset: 96,
      stickyHeight: 0,
      width: 320
    });
    expect(controller.snapshot?.key).toBe("b");
  });

  it("restores to the next surviving item after the anchor is deleted, then falls back to the previous survivor", () => {
    const controller = createVirtualActivityListController<string>();
    const original = rows(["a", "b", "c", "d"]);
    controller.takeSnapshot({
      items: original,
      getItemKey: key,
      virtualItems: virtualItems(["a", "b", "c", "d"]),
      scrollOffset: 52,
      stickyHeight: 0,
      width: 320
    });
    expect(controller.snapshot?.key).toBe("b");
    expect(controller.resolveRestore({
      items: rows(["a", "c", "d"]),
      getItemKey: key,
      virtualItems: virtualItems(["a", "c", "d"]),
      scrollOffset: 52,
      stickyHeight: 0,
      width: 320
    })).toMatchObject({ key: "c", index: 1, reason: "anchor" });

    controller.takeSnapshot({
      items: original,
      getItemKey: key,
      virtualItems: virtualItems(["a", "b", "c", "d"]),
      scrollOffset: 148,
      stickyHeight: 0,
      width: 320
    });
    expect(controller.snapshot?.key).toBe("d");
    expect(controller.resolveRestore({
      items: rows(["a", "b", "c"]),
      getItemKey: key,
      virtualItems: virtualItems(["a", "b", "c"]),
      scrollOffset: 148,
      stickyHeight: 0,
      width: 320
    })).toMatchObject({ key: "c", index: 2, reason: "anchor" });
  });

  it("uses top restore for updates near the top and ignores waterline rows as anchors", () => {
    const controller = createVirtualActivityListController<string>();
    const items: Row[] = [{ id: "line", waterline: true }, { id: "a" }, { id: "b" }];
    controller.takeSnapshot({
      items,
      getItemKey: key,
      isAnchorItem: anchor,
      virtualItems: virtualItems(["line", "a", "b"]),
      scrollOffset: 36,
      stickyHeight: 0,
      width: 320
    });
    expect(controller.snapshot?.key).toBe("a");
    controller.requestTop();
    expect(controller.resolveRestore({
      items,
      getItemKey: key,
      isAnchorItem: anchor,
      virtualItems: virtualItems(["line", "a", "b"]),
      scrollOffset: 12,
      stickyHeight: 0,
      width: 320
    })).toEqual({ offset: 0, reason: "top" });
  });

  it("applies the 32px top threshold relative to the list start instead of the window", () => {
    const controller = createVirtualActivityListController<string>();
    const items = rows(["a", "b", "c"]);
    expect(controller.takeSnapshot({
      items,
      getItemKey: key,
      listStart: 200,
      scrollOffset: 231,
      stickyHeight: 0,
      virtualItems: [
        { key: "a", index: 0, start: 200, size: 40, end: 240 },
        { key: "b", index: 1, start: 248, size: 40, end: 288 }
      ],
      width: 320
    })).toBeNull();
    expect(controller.resolveRestore({
      items,
      getItemKey: key,
      scrollOffset: 231,
      stickyHeight: 0,
      virtualItems: virtualItems(["a", "b", "c"]),
      width: 320
    })).toEqual({ offset: 0, reason: "top" });

    controller.takeSnapshot({
      items,
      getItemKey: key,
      listStart: 200,
      scrollOffset: 233,
      stickyHeight: 0,
      virtualItems: [
        { key: "a", index: 0, start: 200, size: 40, end: 240 },
        { key: "b", index: 1, start: 248, size: 40, end: 288 }
      ],
      width: 320
    });
    expect(controller.snapshot?.key).toBe("a");
  });

  it("cancels a pending top restore when user input arrives first", () => {
    const controller = createVirtualActivityListController<string>();
    const items = rows(["a", "b"]);
    controller.requestTop();
    controller.cancelRestore();
    expect(controller.resolveRestore({
      items,
      getItemKey: key,
      virtualItems: virtualItems(["a", "b"]),
      scrollOffset: 120,
      stickyHeight: 0,
      width: 320
    })).toEqual({ offset: 120, reason: "none" });
  });

  it("notifies subscribers when becoming active or receiving an explicit top request", () => {
    const controller = createVirtualActivityListController<string>();
    let revisions = 0;
    const unsubscribe = controller.subscribe(() => {
      revisions += 1;
    });
    controller.setActive(false);
    expect(revisions).toBe(0);
    controller.setActive(true);
    controller.requestTop();
    unsubscribe();
    controller.requestTop();
    expect(revisions).toBe(2);
  });

  it("clears measured heights when a real width change is observed", () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 64 });
    controller.measure("a", 120);
    expect(controller.resetForWidth(320)).toBe(true);
    expect(controller.estimate("a")).toBe(120);
    expect(controller.resetForWidth(360)).toBe(true);
    expect(controller.estimate("a")).toBe(64);
    expect(controller.generation).toBe(1);
  });
});
