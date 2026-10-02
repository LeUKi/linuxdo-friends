import type { ActivityItem } from "../shared/types";
import type { DredgeRuleConditionResult, DredgeRuleConditions } from "../domain/laoFinds";

export interface DredgeRuleTestRequest { rule: DredgeRuleConditions; item: ActivityItem }
export type DredgeRuleTestResponse = { ok: true; result: DredgeRuleConditionResult } | { ok: false; error: string };

/** One disposable worker per explicit test isolates pathological regular expressions. */
export class DredgeRuleTestRunner {
  private active: { cancel: () => void } | null = null;

  constructor(private createWorker: () => Worker = () => new Worker(new URL("./workers/dredgeRuleTest.worker.ts", import.meta.url), { type: "module" })) {}

  run(rule: DredgeRuleConditions, item: ActivityItem): Promise<DredgeRuleConditionResult> {
    this.cancel();
    return new Promise((resolve, reject) => {
      let worker: Worker;
      try { worker = this.createWorker(); } catch { reject(new Error("无法启动本地测试，请重新打开设置页后重试。")); return; }
      let settled = false;
      const finish = (result?: DredgeRuleConditionResult, error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
        if (this.active === task) this.active = null;
        if (error) reject(error); else resolve(result!);
      };
      const task = { cancel: () => finish(undefined, new DOMException("测试已取消。", "AbortError")) };
      const timer = setTimeout(() => finish(undefined, new Error("本地测试超过 2 秒，已停止。请缩短样例或检查正则表达式。")), 2000);
      this.active = task;
      worker.onmessage = (event: MessageEvent<DredgeRuleTestResponse>) => {
        if (event.data?.ok === true) finish(event.data.result);
        else finish(undefined, new Error(event.data?.ok === false ? event.data.error : "本地测试返回了无效结果。"));
      };
      worker.onerror = (event) => { event.preventDefault(); finish(undefined, new Error("本地测试失败，请检查表达式后重试。")); };
      try { worker.postMessage({ rule, item } satisfies DredgeRuleTestRequest); }
      catch { finish(undefined, new Error("无法发送本地测试样例，请重试。")); }
    });
  }

  cancel(): void { this.active?.cancel(); }
}
