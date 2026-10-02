import React, { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { overlayFocusableElements, useAnchoredLayer } from "./FloatingLayer";

/** Native disclosure semantics, with the contents positioned outside the editor's clipping container. */
export function ExpressionMenu({ label, children, className = "", align = "end", trigger = "⋯" }: {
  label: string;
  children: ReactNode;
  className?: string;
  align?: "start" | "end";
  trigger?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const composing = useRef(false);
  const { refs, floatingStyles, portalTarget, id, close, isInside } = useAnchoredLayer({
    open,
    placement: `bottom-${align}`,
    gap: 4,
    minWidth: 180,
    maxWidth: 270,
    maxHeight: 300,
    onOpenChange: setOpen,
    restoreFocusRef: summary,
    manageFocus: false
  });

  function handleKeyDown(event: React.KeyboardEvent) {
    if (!open) return;
    const ime = composing.current || event.nativeEvent.isComposing || event.keyCode === 229;
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!ime) { event.preventDefault(); close(true); }
      return;
    }
    if (ime || event.key !== "Tab") return;
    const controls = refs.floating.current ? overlayFocusableElements(refs.floating.current) : [];
    const target = event.target;
    if (target === summary.current && !event.shiftKey && controls[0]) {
      event.preventDefault();
      controls[0].focus();
    } else if (target === controls[0] && event.shiftKey) {
      event.preventDefault();
      summary.current?.focus();
    } else if (target === controls.at(-1) && !event.shiftKey) {
      // A portal sits later in the DOM. Leave after its trigger in the logical form order.
      const owner = details.current?.ownerDocument;
      const all = owner ? overlayFocusableElements(owner).filter((element) => !refs.floating.current?.contains(element)) : [];
      const index = summary.current ? all.indexOf(summary.current) : -1;
      const next = index >= 0 ? all[index + 1] : undefined;
      if (next) { event.preventDefault(); next.focus(); }
      close(false);
    } else if (target === summary.current && event.shiftKey) close(false);
  }

  const content = open ? <div id={id} ref={refs.setFloating} className="expression-menu-items" data-expression-layer="menu" aria-label={label}
    style={{ ...floatingStyles, zIndex: 1100 }}
    onClick={(event) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (button && !button.disabled) close(true);
    }}>{children}</div> : null;

  return <details ref={details} className={`expression-menu ${className}`} data-expression-layer="menu" open={open}
    onToggle={(event) => { if (event.currentTarget.open !== open) setOpen(event.currentTarget.open); }}
    onKeyDown={handleKeyDown}
    onBlurCapture={(event) => { if (!isInside(event.relatedTarget)) close(false); }}
    onCompositionStartCapture={() => { composing.current = true; }} onCompositionEndCapture={() => { composing.current = false; }}>
    <summary ref={(element) => { summary.current = element; refs.setReference(element); }} aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={(event) => { event.preventDefault(); setOpen((previous) => !previous); }}>{trigger}</summary>
    {portalTarget && content ? createPortal(content, portalTarget) : null}
  </details>;
}
