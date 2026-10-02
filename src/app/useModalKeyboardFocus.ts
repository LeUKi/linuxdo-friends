import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { overlayFocusableElements } from "./FloatingLayer";

function modalElements(root: Document | ShadowRoot): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[role='dialog'][aria-modal='true']")).filter((item) => item.isConnected);
}

function topModalFor(dialog: HTMLElement): HTMLElement | null {
  return modalElements(dialog.getRootNode() as Document | ShadowRoot).at(-1) ?? null;
}

function eventTargetsDialog(event: KeyboardEvent, dialog: HTMLElement): boolean {
  const pathDialog = event.composedPath().find((item): item is HTMLElement => {
    return item instanceof HTMLElement && item.matches("[role='dialog'][aria-modal='true']");
  });
  if (pathDialog) return pathDialog === dialog;
  return topModalFor(dialog) === dialog;
}

export function useModalKeyboardFocus({
  initialFocusSelector = "input, button, textarea, select, [tabindex]",
  onKeyboardClose,
  open = true,
  restoreFocusRef
}: {
  initialFocusSelector?: string;
  onKeyboardClose: () => void;
  open?: boolean;
  restoreFocusRef?: RefObject<HTMLElement | null>;
}) {
  const [dialog, setDialog] = useState<HTMLElement | null>(null);
  const latest = useRef({ onKeyboardClose, restoreFocusRef });
  const restoreRequested = useRef<HTMLElement | null>(null);
  latest.current = { onKeyboardClose, restoreFocusRef };
  const dialogRef = useCallback((node: HTMLElement | null) => {
    setDialog(node);
  }, []);

  useLayoutEffect(() => {
    if (!open || !dialog) return;
    dialog.querySelector<HTMLElement>(initialFocusSelector)?.focus({ preventScroll: true });
  }, [dialog, initialFocusSelector, open]);

  useEffect(() => {
    if (!open || !dialog) return undefined;
    const currentDialog = dialog;
    const owner = dialog.ownerDocument;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || !eventTargetsDialog(event, currentDialog)) return;
      if (event.key === "Tab") {
        const controls = overlayFocusableElements(currentDialog);
        if (!controls.length) return;
        const root = currentDialog.getRootNode() as Document | ShadowRoot;
        const active = root.activeElement;
        const first = controls[0];
        const last = controls.at(-1)!;
        if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      restoreRequested.current = latest.current.restoreFocusRef?.current ?? null;
      latest.current.onKeyboardClose();
    }
    owner.addEventListener("keydown", handleKeyDown);
    return () => {
      owner.removeEventListener("keydown", handleKeyDown);
      const restoreTarget = restoreRequested.current;
      restoreRequested.current = null;
      if (restoreTarget) {
        queueMicrotask(() => {
          if (restoreTarget.isConnected) restoreTarget.focus({ preventScroll: true });
        });
      }
    };
  }, [dialog, open]);

  return dialogRef;
}
