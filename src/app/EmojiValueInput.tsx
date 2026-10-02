import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import type { EmojiCatalogEntry } from "../domain/emojiCatalog";
import { EmojiImage } from "./EmojiImage";
import { EmojiPickerPanel } from "./EmojiPickerPanel";
import { overlayFocusableElements, useAnchoredLayer } from "./FloatingLayer";
import "../styles/parts/10-emoji-popover.css";

export interface EmojiValueInputProps {
  value: string;
  onChange: (value: string) => void;
  entries: readonly EmojiCatalogEntry[];
  label: string;
  readOnly?: boolean;
  onBlur?: () => void;
}

/** An editable name with a non-modal picker; search never edits the name. */
export function EmojiValueInput({ value, onChange, entries, label, readOnly = false, onBlur }: EmojiValueInputProps) {
  const input = useRef<HTMLInputElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [initialFocus, setInitialFocus] = useState<"input" | "search" | "grid">("input");
  const entry = entries.find((candidate) => candidate.name === value) ?? { name: value, group: "自定义名称" };
  const { refs, elements, floatingStyles, portalTarget, id, close, isInside } = useAnchoredLayer({
    open,
    placement: "bottom-start",
    gap: 6,
    maxWidth: 560,
    maxHeight: 510,
    onOpenChange: setOpen,
    restoreFocusRef: input,
    manageFocus: false
  });
  function show(focus: typeof initialFocus) {
    if (readOnly) return;
    if (!open) setQuery("");
    setInitialFocus(focus);
    setOpen(true);
    if (open && focus !== "input") refs.floating.current?.querySelector<HTMLElement>(focus === "search" ? "input" : '[role="grid"]')?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!open || !elements.floating || initialFocus === "input") return;
    elements.floating.querySelector<HTMLElement>(initialFocus === "search" ? "input" : '[role="grid"]')?.focus({ preventScroll: true });
  }, [open, elements.floating, initialFocus]);
  useEffect(() => {
    if (readOnly) setOpen(false);
  }, [readOnly]);

  function onKeyDownCapture(event: React.KeyboardEvent) {
    const ime = composing.current || event.nativeEvent.isComposing || event.keyCode === 229;
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      if (!ime) { event.preventDefault(); close(true); }
      return;
    }
    if (ime || readOnly) return;
    if (event.key === "Tab" && open && refs.floating.current) {
      const controls = overlayFocusableElements(refs.floating.current);
      if (event.shiftKey && event.target === controls[0]) {
        event.preventDefault();
        close(true);
      } else if (!event.shiftKey && event.target === controls.at(-1) && anchor.current) {
        // The popup is portaled after the dialog. Exit after this value in form order.
        const all = overlayFocusableElements(anchor.current.ownerDocument).filter((element) => !refs.floating.current?.contains(element));
        const lastAnchorControl = overlayFocusableElements(anchor.current).at(-1);
        const index = lastAnchorControl ? all.indexOf(lastAnchorControl) : -1;
        const next = index >= 0 ? all[index + 1] : undefined;
        if (next) { event.preventDefault(); next.focus(); }
        close(false);
      }
      return;
    }
    if (event.key === "ArrowDown" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      event.stopPropagation();
      show("grid");
    }
  }
  function onBlurCapture(event: React.FocusEvent) {
    if (isInside(event.relatedTarget)) return;
    setOpen(false);
    onBlur?.();
  }

  return <div className="emoji-value-input" ref={(element) => { anchor.current = element; refs.setReference(element); }} onKeyDownCapture={onKeyDownCapture} onBlurCapture={onBlurCapture} onCompositionStartCapture={() => { composing.current = true; }} onCompositionEndCapture={() => { composing.current = false; }}>
    {value ? <EmojiImage entry={entry} className="emoji-value-thumbnail" decorative fallbackText="◇" /> : <span className="emoji-value-empty" aria-hidden="true">☺</span>}
    <input ref={input} aria-label={label} role="combobox" aria-haspopup="dialog" aria-controls={open ? id : undefined} aria-expanded={open} autoComplete="off" spellCheck={false} placeholder="表情名称" value={value} readOnly={readOnly} onChange={(event) => { if (!readOnly) onChange(event.target.value); }} onClick={() => show("input")} />
    <button type="button" className="emoji-value-toggle" aria-label={`选择${label}`} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} disabled={readOnly} onClick={() => open ? close(true) : show("search")}><ChevronDown size={16} aria-hidden="true" /></button>
    {open && portalTarget ? createPortal(<div id={id} ref={refs.setFloating} className="emoji-value-popover" data-expression-layer="emoji" role="dialog" aria-label={`选择${label}`} style={{ ...floatingStyles, overflow: "hidden" }}>
      <EmojiPickerPanel entries={entries} value={value} query={query} onQueryChange={setQuery} onSelect={(name) => { onChange(name); close(true); }} />
    </div>, portalTarget) : null}
  </div>;
}
