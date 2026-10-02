import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Pencil, X } from "lucide-react";
import { createPortal } from "react-dom";
import { friendNoteLength, MAX_FRIEND_NOTE_LENGTH, normalizeFriendNoteInput } from "../domain/friendNote";
import type { Username } from "../shared/types";
import { OverlayPortal, OverlayScope, useAnchoredLayer } from "./FloatingLayer";
import { useModalKeyboardFocus } from "./useModalKeyboardFocus";

export type FriendNoteSurface = "side-panel" | "settings" | "user-card" | "profile" | "post";

export interface FriendNoteSaveResult {
  ok: boolean;
  error?: string;
}

interface TooltipPosition {
  left: number;
  top: number;
  placement: "top" | "bottom";
}

function useFriendNoteTooltip<T extends HTMLElement>({
  enabled,
  note,
  tooltipPortalTarget,
  triggerRef
}: {
  enabled: boolean;
  note: string;
  tooltipPortalTarget?: Element | DocumentFragment;
  triggerRef: React.RefObject<T | null>;
}) {
  const [visible, setVisible] = useState(false);
  const hide = useCallback(() => setVisible(false), []);
  const show = useCallback(() => setVisible(true), []);
  const handleTriggerKeyDown = useCallback((event: React.KeyboardEvent) => {
    if (!visible || !enabled || event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    setVisible(false);
  }, [enabled, visible]);
  const toggle = useCallback(() => setVisible((current) => !current), []);
  const tooltipVisible = visible && enabled;
  const layer = useAnchoredLayer({
    open: tooltipVisible,
    onOpenChange: setVisible,
    placement: "top",
    gap: 8,
    maxWidth: 320,
    manageFocus: false,
    portalTarget: tooltipPortalTarget
  });
  const setTrigger = useCallback(
    (node: T | null) => {
      triggerRef.current = node;
      layer.refs.setReference(node);
    },
    [layer.refs, triggerRef]
  );

  useEffect(() => {
    if (!enabled) setVisible(false);
  }, [enabled, note]);

  useEffect(() => {
    function hideAll() {
      setVisible(false);
    }
    document.addEventListener("friend-note:hide-tooltips", hideAll);
    return () => document.removeEventListener("friend-note:hide-tooltips", hideAll);
  }, []);


  return {
    handleTriggerKeyDown,
    hide,
    setTrigger,
    show,
    toggle,
    tooltipId: layer.id,
    visible: tooltipVisible,
    tooltip:
      tooltipVisible && layer.portalTarget
        ? createPortal(
            <span
              className="friend-note-tooltip"
              id={layer.id}
              ref={layer.refs.setFloating}
              role="tooltip"
              style={{ ...layer.floatingStyles, pointerEvents: "none", overflow: "visible" }}
            >
              {note}
            </span>,
            layer.portalTarget
          )
        : null
  };
}

export function friendNoteTooltipPosition(
  trigger: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  tooltip: { width: number; height: number },
  viewport: { width: number; height: number }
): TooltipPosition {
  const margin = 12;
  const gap = 8;
  const preferredTop = trigger.top - tooltip.height - gap;
  const placement = preferredTop >= margin ? "top" : "bottom";
  const rawTop = placement === "top" ? preferredTop : trigger.bottom + gap;
  const top = Math.min(Math.max(margin, rawTop), Math.max(margin, viewport.height - tooltip.height - margin));
  const centeredLeft = (trigger.left + trigger.right - tooltip.width) / 2;
  const left = Math.min(Math.max(margin, centeredLeft), Math.max(margin, viewport.width - tooltip.width - margin));
  return { left, top, placement };
}

export function FriendNotePreview({
  className,
  note,
  surface,
  tooltipPortalTarget
}: {
  className?: string;
  note: string;
  surface: FriendNoteSurface;
  tooltipPortalTarget?: Element | DocumentFragment;
}) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const tooltip = useFriendNoteTooltip({ enabled: overflowing, note, tooltipPortalTarget, triggerRef });
  const hideTooltip = tooltip.hide;

  const measureOverflow = useCallback(() => {
    const trigger = triggerRef.current;
    const nextOverflowing = Boolean(trigger && trigger.scrollWidth > trigger.clientWidth);
    setOverflowing(nextOverflowing);
    if (!nextOverflowing) hideTooltip();
    return nextOverflowing;
  }, [hideTooltip]);

  useLayoutEffect(() => {
    measureOverflow();
    const trigger = triggerRef.current;
    if (!trigger || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measureOverflow);
    observer.observe(trigger);
    return () => observer.disconnect();
  }, [measureOverflow, note, surface]);

  function showIfOverflowing() {
    if (measureOverflow()) tooltip.show();
  }

  function togglePreview(event: React.MouseEvent) {
    if (!measureOverflow()) return;
    event.preventDefault();
    event.stopPropagation();
    tooltip.toggle();
  }

  return (
    <>
      <span
        className={`friend-note-preview friend-note-preview-${surface}${className ? ` ${className}` : ""}`}
        ref={tooltip.setTrigger}
        tabIndex={overflowing ? 0 : undefined}
        aria-describedby={tooltip.visible ? tooltip.tooltipId : undefined}
        onBlur={tooltip.hide}
        onClick={togglePreview}
        onFocus={showIfOverflowing}
        onKeyDown={tooltip.handleTriggerKeyDown}
        onMouseEnter={showIfOverflowing}
        onMouseLeave={tooltip.hide}
      >
        {note}
      </span>
      {tooltip.tooltip}
    </>
  );
}

export function FriendNoteEditButton({
  ariaLabel,
  className = "candidate-note-edit",
  disabled,
  note,
  onClick,
  showNoteTooltip = false,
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
  username: Username;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hasNote = note.trim().length > 0;
  const tooltipEnabled = showNoteTooltip && hasNote && !disabled;
  const tooltip = useFriendNoteTooltip({
    enabled: tooltipEnabled,
    note,
    tooltipPortalTarget,
    triggerRef
  });
  const nativeTitle = tooltipEnabled ? undefined : title ?? (showNoteTooltip ? undefined : "编辑备注");

  return (
    <>
      <button
        className={`${className} ${hasNote ? "has-note" : "is-empty"}`}
        type="button"
        ref={tooltip.setTrigger}
        onClick={(event) => {
          tooltip.hide();
          onClick(event);
        }}
        onBlur={tooltip.hide}
        onFocus={tooltipEnabled ? tooltip.show : undefined}
        onKeyDown={tooltip.handleTriggerKeyDown}
        onMouseEnter={tooltipEnabled ? tooltip.show : undefined}
        onMouseLeave={tooltip.hide}
        disabled={disabled}
        title={nativeTitle}
        aria-describedby={tooltip.visible ? tooltip.tooltipId : undefined}
        aria-label={ariaLabel ?? `编辑 @${username} 的备注`}
      >
        <Pencil size={14} aria-hidden="true" />
      </button>
      {tooltip.tooltip}
    </>
  );
}

export function FriendNoteDialog({
  initialNote,
  onClose,
  onSave,
  restoreFocusRef,
  username
}: {
  initialNote: string;
  onClose: () => void;
  onSave: (note: string) => Promise<FriendNoteSaveResult>;
  restoreFocusRef?: React.RefObject<HTMLElement | null>;
  username: Username;
}) {
  const inputId = useId();
  const helpId = useId();
  const [draft, setDraft] = useState(initialNote);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const setDialogRef = useModalKeyboardFocus({
    initialFocusSelector: "input",
    onKeyboardClose: onClose,
    open: !saving,
    restoreFocusRef
  });
  const normalized = normalizeFriendNoteInput(draft);
  const length = friendNoteLength(normalized);
  const overLimit = length > MAX_FRIEND_NOTE_LENGTH;

  useEffect(() => {
    setDraft(initialNote);
    setError(null);
  }, [initialNote, username]);

  useEffect(() => {
    document.dispatchEvent(new Event("friend-note:hide-tooltips"));
  }, []);

  async function save() {
    if (saving || overLimit) return;
    setSaving(true);
    setError(null);
    const result = await onSave(normalized);
    setSaving(false);
    if (result.ok) {
      onClose();
      return;
    }
    setError(result.error ?? "备注保存失败。");
  }

  return (
    <OverlayPortal>
      <div className="modal-backdrop friend-note-backdrop" role="presentation" onClick={() => !saving && onClose()}>
      <section
        className="modal friend-note-modal"
        ref={setDialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${inputId}-title`}
        onClick={(event) => event.stopPropagation()}
      >
        <OverlayScope className="modal-overlay-host">
          <div className="modal-head">
            <div>
              <h2 id={`${inputId}-title`}>编辑备注</h2>
              <p className="friend-note-dialog-user">@{username}</p>
            </div>
            <button className="icon-button" type="button" disabled={saving} onClick={onClose} aria-label="关闭备注编辑">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <label className="friend-note-field" htmlFor={inputId}>
          <span>备注</span>
          <input
            id={inputId}
            value={draft}
            autoFocus
            autoComplete="off"
            aria-describedby={helpId}
            aria-invalid={overLimit || Boolean(error)}
            disabled={saving}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void save();
              }
            }}
            placeholder="例如：上次聊过 NAS"
          />
        </label>
        <div className="friend-note-field-meta" id={helpId}>
          <span className={overLimit ? "is-error" : undefined}>{length}/{MAX_FRIEND_NOTE_LENGTH}</span>
          <span>留空保存即可清除</span>
        </div>
        {error ? <p className="friend-note-dialog-error" role="alert">{error}</p> : null}
          <div className="friend-note-dialog-actions">
            <button className="primary-action" type="button" disabled={saving || overLimit} onClick={() => void save()}>
              {saving ? "保存中" : "保存"}
            </button>
            <button className="small-action" type="button" disabled={saving} onClick={onClose}>
              取消
            </button>
          </div>
        </OverlayScope>
      </section>
      </div>
    </OverlayPortal>
  );
}
