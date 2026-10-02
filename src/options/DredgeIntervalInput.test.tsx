import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DredgeIntervalInput } from "./DredgeIntervalInput";

let host: HTMLDivElement;
let root: Root;
const save = vi.fn<(minutes: number) => Promise<void>>();
const input = () => host.querySelector<HTMLInputElement>('input[aria-label="打捞间隔数值"]')!;
const unit = () => host.querySelector<HTMLSelectElement>('select')!;
async function render(minutes = 20) {
  await act(async () => root.render(<DredgeIntervalInput minutes={minutes} onSave={save} />));
}
async function fill(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function select(value: string) {
  await act(async () => {
    unit().value = value;
    unit().dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function blur() { await act(async () => input().dispatchEvent(new FocusEvent("focusout", { bubbles: true }))); }
async function enter() { await act(async () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))); }

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  save.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe("dredge interval setting", () => {
  it("shows whole-minute settings in minutes and converts the unit without saving", async () => {
    await render();
    expect(input().value).toBe("20");
    expect(unit().value).toBe("minutes");
    await select("seconds");
    expect(input().value).toBe("1200");
    expect(input().min).toBe("10");
    expect(input().max).toBe("43200");
    await select("minutes");
    expect(input().value).toBe("20");
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps empty and incomplete input until blur or Enter, then saves 10 seconds once", async () => {
    await render(10 / 60);
    expect(unit().value).toBe("seconds");
    await fill("");
    expect(input().value).toBe("");
    expect(save).not.toHaveBeenCalled();
    await blur();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("请填写打捞间隔。");
    await fill("9");
    await enter();
    expect(save).not.toHaveBeenCalled();
    expect(input().getAttribute("aria-invalid")).toBe("true");
    await fill("11");
    expect(save).not.toHaveBeenCalled();
    await blur();
    expect(save).toHaveBeenLastCalledWith(11 / 60);
    await fill("10");
    await enter();
    await blur();
    expect(save).toHaveBeenLastCalledWith(10 / 60);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("warns below 60 seconds but not at 60, and accepts the 720-minute maximum", async () => {
    await render(59 / 60);
    expect(host.querySelector('.refresh-menu-warning')?.textContent).toContain("可能更容易触发网站验证或限流");
    await fill("60");
    expect(host.querySelector('.refresh-menu-warning')).toBeNull();
    await enter();
    expect(save).toHaveBeenLastCalledWith(1);
    await select("minutes");
    await fill("721");
    await blur();
    expect(save).toHaveBeenCalledTimes(1);
    await fill("720");
    await enter();
    expect(save).toHaveBeenLastCalledWith(720);
  });

  it("disables pending saves, shows failure beside input, and accepts external updates", async () => {
    let reject!: (reason: Error) => void;
    save.mockImplementationOnce(() => new Promise<void>((_resolve, fail) => { reject = fail; }));
    await render();
    await fill("30");
    await enter();
    expect(input().disabled).toBe(true);
    await enter();
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => reject(new Error("保存失败，请重试。")));
    expect(input().disabled).toBe(false);
    expect(input().value).toBe("30");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("保存失败，请重试。");
    await render(59 / 60);
    expect(input().value).toBe("59");
    expect(unit().value).toBe("seconds");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});
