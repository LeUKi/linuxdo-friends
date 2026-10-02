import { afterEach, describe, expect, it, vi } from "vitest";
import { DredgeRuleTestRunner } from "./dredgeRuleTestClient";
import type { DredgeRuleConditions } from "../domain/laoFinds";

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
}
const rule: DredgeRuleConditions = { usernames: "all", cases: [{ id: "reply-case", kind: "reply", expression: null }] };
const item = { id: "one", username: "alice", kind: "reply" as const, title: "" };
const result = {
  matches: true,
  userMatches: true,
  kindMatches: true,
  matchingCaseIds: ["reply-case"],
  expressionResult: true,
  trace: null,
  caseResults: [{ caseId: "reply-case", kind: "reply" as const, kindMatches: true, expressionResult: true, trace: null, matches: true }]
};
afterEach(() => vi.useRealTimers());

describe("rule test worker lifecycle", () => {
  it("creates no worker until an explicit test and terminates it on success", async () => {
    const worker = new FakeWorker();
    const factory = vi.fn(() => worker as unknown as Worker);
    const runner = new DredgeRuleTestRunner(factory);
    expect(factory).not.toHaveBeenCalled();
    const promise = runner.run(rule, item);
    expect(worker.postMessage).toHaveBeenCalledWith({ rule, item });
    worker.onmessage?.({ data: { ok: true, result } } as MessageEvent);
    await expect(promise).resolves.toEqual(result);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("terminates an unresponsive regular expression after two seconds", async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const runner = new DredgeRuleTestRunner(() => worker as unknown as Worker);
    const promise = runner.run(rule, item);
    const rejection = expect(promise).rejects.toThrow("2 秒");
    await vi.advanceTimersByTimeAsync(2000);
    await rejection;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("cancels the previous worker and ignores late results when starting another test", async () => {
    const first = new FakeWorker();
    const second = new FakeWorker();
    const factory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const runner = new DredgeRuleTestRunner(factory);
    const pending = runner.run(rule, item);
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const lateHandler = first.onmessage;
    const current = runner.run(rule, item);
    lateHandler?.({ data: { ok: true, result: { ...result, matches: false } } } as MessageEvent);
    second.onmessage?.({ data: { ok: true, result } } as MessageEvent);
    await rejected;
    await expect(current).resolves.toEqual(result);
    expect(first.terminate).toHaveBeenCalledOnce();
    runner.cancel();
  });

  it("reports worker errors and can cancel on unmount without waiting", async () => {
    const worker = new FakeWorker();
    const runner = new DredgeRuleTestRunner(() => worker as unknown as Worker);
    const promise = runner.run(rule, item);
    worker.onerror?.({ preventDefault() {} } as ErrorEvent);
    await expect(promise).rejects.toThrow("本地测试");
    const pending = runner.run(rule, item);
    runner.cancel();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
