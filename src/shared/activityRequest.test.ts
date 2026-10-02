import { afterEach, describe, expect, it, vi } from "vitest";
import { ActivityRequestError, runActivityRequest } from "./activityRequest";

afterEach(() => vi.useRealTimers());

describe("activity request lifetime", () => {
  it("rejects cancellation even when the aborted operation rejects with a browser AbortError", async () => {
    const controller = new AbortController();
    const task = runActivityRequest((signal) => new Promise<void>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }), { signal: controller.signal });
    const result = expect(task).rejects.toMatchObject({ reason: "cancelled" });
    controller.abort();
    await result;
  });

  it("cleans timers and signal listeners on success instead of aborting completed requests later", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    let requestSignal!: AbortSignal;
    expect(await runActivityRequest(async (signal) => {
      requestSignal = signal;
      return 42;
    }, { signal: controller.signal })).toBe(42);
    expect(vi.getTimerCount()).toBe(0);
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    controller.abort();
    expect(requestSignal.aborted).toBe(false);
  });

  it("does not start an already cancelled request and bounds a custom message deadline", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    controller.abort();
    const operation = vi.fn(async () => undefined);
    await expect(runActivityRequest(operation, { signal: controller.signal })).rejects.toBeInstanceOf(ActivityRequestError);
    expect(operation).not.toHaveBeenCalled();
    const task = runActivityRequest(() => new Promise(() => undefined), { timeoutMs: 35_000 });
    const result = expect(task).rejects.toMatchObject({ reason: "timeout" });
    await vi.advanceTimersByTimeAsync(35_000);
    await result;
    expect(vi.getTimerCount()).toBe(0);
  });
});
