import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, Square } from "lucide-react";
import { useAtomValue, useSetAtom } from "jotai";
import { siteDataProgressAtom, stopActivityRefreshAtom } from "../state/atoms";

/** Shared by the side panel and settings; availability never depends on request targets. */
export function StopActivityControl({ runId, taskId, active = true, feedbackTarget }: { runId?: string; taskId?: string; active?: boolean; feedbackTarget?: HTMLElement | null }) {
  const stop = useSetAtom(stopActivityRefreshAtom);
  const progress = useAtomValue(siteDataProgressAtom);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const requestGeneration = useRef(0);
  const identity = useRef<string | undefined>(undefined);
  const lastTarget = useRef({ runId, taskId });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; requestGeneration.current += 1; };
  }, []);
  useEffect(() => {
    if (!active) return;
    lastTarget.current = { runId, taskId };
    const nextIdentity = runId ? `run:${runId}` : `task:${taskId ?? ""}`;
    if (identity.current === nextIdentity) return;
    identity.current = nextIdentity;
    requestGeneration.current += 1;
    setPending(false);
    setFeedback(null);
  }, [active, runId, taskId]);

  async function handleStop() {
    if (pending) return;
    const generation = ++requestGeneration.current;
    setPending(true);
    setFeedback(null);
    try {
      const result = await stop(active ? { runId, taskId } : lastTarget.current);
      if (!mounted.current || generation !== requestGeneration.current) return;
      setFeedback(result.ok ? null : { message: result.error, error: true });
    } catch (error) {
      if (!mounted.current || generation !== requestGeneration.current) return;
      setFeedback({ message: error instanceof Error ? error.message : "停止失败，请重试。", error: true });
    } finally {
      if (mounted.current && generation === requestGeneration.current) setPending(false);
    }
  }

  const target = active ? { runId, taskId } : lastTarget.current;
  const cancellationWarning = progress?.taskType === "activity" && progress.status === "cancelled"
    && (target.runId ? progress.timedRunId === target.runId : Boolean(target.taskId && progress.taskId === target.taskId))
    ? progress.cancellationWarning : undefined;
  if (!active && !pending && !feedback && !cancellationWarning) return null;
  const showAction = active || pending || feedback?.error;
  const feedbackContent = feedback || cancellationWarning ? <>
    {feedback ? <span className={`stop-activity-feedback${feedback.error ? " is-error" : ""}`} role={feedback.error ? "alert" : "status"}>{feedback.message}</span> : null}
    {cancellationWarning ? <span className="stop-activity-feedback is-error" role="status">{cancellationWarning}</span> : null}
  </> : null;
  const inlineFeedback = feedbackTarget === undefined ? feedbackContent : null;
  return (
    <>
      {showAction || inlineFeedback ? <div className="stop-activity-control">
        {showAction ? <button className="small-action stop-activity-button" type="button" disabled={pending} onClick={() => void handleStop()} title="停止当前打捞，同时关闭自动捞料；已收录内容会保留。">
          {pending ? <LoaderCircle size={13} className="spin-icon" aria-hidden="true" /> : <Square size={13} aria-hidden="true" />}
          {pending ? "正在停止…" : feedback?.error ? "重试停止" : "停止"}
        </button> : null}
        {inlineFeedback}
      </div> : null}
      {feedbackTarget && feedbackContent ? createPortal(feedbackContent, feedbackTarget) : null}
    </>
  );
}
