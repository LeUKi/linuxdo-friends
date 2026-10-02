import React, { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { autoUpdate, flip, hide, offset, shift, size, useFloating, type Placement } from "@floating-ui/react";
import { createPortal } from "react-dom";

const OverlayContext = createContext<{ target: HTMLElement | null } | undefined>(undefined);
let modalOrder = 0;

function createHost(reference: Element | null, owner: Document): HTMLElement {
  const host = owner.createElement("div");
  host.className = "app-overlay-host";
  host.dataset.overlayHost = "";
  const root = reference?.getRootNode();
  if (root instanceof ShadowRoot) {
    // Standalone injected consumers retain scoped styles and theme tokens.
    host.classList.add("linuxdo-friends-menu-root");
    const theme = reference?.closest<HTMLElement>("[data-linuxdo-friends-theme]")?.dataset.linuxdoFriendsTheme;
    if (theme) host.dataset.linuxdoFriendsTheme = theme;
    root.append(host);
  } else owner.body.append(host);
  return host;
}

/** A surface supplies a styled external target, or gets a clean document-level layer. */
export function OverlayProvider({ target, children }: { target?: HTMLElement | null; children?: ReactNode }) {
  const [owned, setOwned] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (target !== undefined) return;
    const host = createHost(null, document);
    setOwned(host);
    return () => { host.remove(); };
  }, [target]);
  return <OverlayContext.Provider value={{ target: target === undefined ? owned : target }}>{children}</OverlayContext.Provider>;
}

/** Place inside a non-clipping dialog; its portals remain owned by that dialog. */
export function OverlayScope({ children, className = "" }: { children: ReactNode; className?: string }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  return <OverlayContext.Provider value={{ target }}>
    {children}
    <div ref={setTarget} className={`app-overlay-host app-overlay-host-dialog ${className}`} data-overlay-host="" />
  </OverlayContext.Provider>;
}

/** Portal the backdrop too: container queries/containment can constrain fixed dialogs. */
export function OverlayPortal({ children, local = false }: { children: ReactNode; local?: boolean }) {
  const [reference, setReference] = useState<HTMLSpanElement | null>(null);
  const [order] = useState(() => ++modalOrder);
  const target = useOverlayTarget(reference);
  if (local) return <>{children}</>;
  return <><span hidden ref={setReference} data-overlay-anchor="" />{target ? createPortal(<div className="app-modal-layer" style={{ zIndex: 2000 + order }}>{children}</div>, target) : null}</>;
}

export function useOverlayTarget(reference: Element | null): HTMLElement | null {
  const context = useContext(OverlayContext);
  const legacy = reference?.closest<HTMLElement>("[data-expression-layer-host]") ?? null;
  const [owned, setOwned] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (context || legacy || !reference) return;
    const host = createHost(reference, reference.ownerDocument);
    setOwned(host);
    return () => { host.remove(); };
  }, [Boolean(context), legacy, reference]);
  return context ? context.target : legacy ?? owned;
}

const focusSelector = 'button, input, select, textarea, a[href], summary, [tabindex]';
export function overlayFocusableElements(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(focusSelector)].filter((element) => {
    if (element.tabIndex < 0 || element.matches(":disabled") || element.closest("[hidden], [inert], [aria-hidden='true']")) return false;
    const closed = element.closest("details:not([open])");
    if (closed && closed.querySelector("summary") !== element) return false;
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    return style?.display !== "none" && style?.visibility !== "hidden";
  });
}

interface LayerEntry { anchor: Element; floating: HTMLElement; inside: (target: EventTarget | null) => boolean; dismiss: (restore: boolean) => void }
const stacks = new WeakMap<Document, LayerEntry[]>();

export interface AnchoredLayerOptions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  placement?: Placement;
  gap?: number;
  minWidth?: number;
  maxWidth?: number;
  maxHeight?: number;
  restoreFocusRef?: RefObject<HTMLElement | null>;
  manageFocus?: boolean;
  portalTarget?: Element | DocumentFragment | null;
}

export function useAnchoredLayer(options: AnchoredLayerOptions) {
  const { open, placement = "bottom-end", gap = 6, minWidth = 0, maxWidth = 320, maxHeight = 460, manageFocus = true } = options;
  const latest = useRef(options); latest.current = options;
  const id = useId();
  const floating = useFloating({
    open, placement, strategy: "fixed", whileElementsMounted: autoUpdate,
    middleware: [offset(gap), flip({ padding: 8 }), shift({ padding: 8 }), size({ padding: 8,
      apply({ availableWidth, availableHeight, elements }) {
        Object.assign(elements.floating.style, {
          minWidth: `${Math.max(0, Math.min(minWidth, availableWidth))}px`,
          maxWidth: `${Math.max(0, Math.min(maxWidth, availableWidth))}px`,
          maxHeight: `${Math.max(0, Math.min(maxHeight, availableHeight))}px`
        });
        elements.floating.style.setProperty("--overlay-available-width", `${Math.max(0, availableWidth)}px`);
        elements.floating.style.setProperty("--overlay-available-height", `${Math.max(0, availableHeight)}px`);
      }
    }), hide({ strategy: "referenceHidden" })]
  });
  const anchor = floating.elements.reference instanceof Element ? floating.elements.reference : null;
  const target = useOverlayTarget(anchor);
  const portalTarget = options.portalTarget === undefined ? target : options.portalTarget;
  const isInside = useCallback((target: EventTarget | null): boolean => {
    if (!(target instanceof Node)) return false;
    if (anchor?.contains(target) || floating.refs.floating.current?.contains(target)) return true;
    // Nested portals count as inside their logical parent even outside its DOM.
    const stack = anchor ? stacks.get(anchor.ownerDocument) : undefined;
    return Boolean(stack?.some((layer) => floating.refs.floating.current?.contains(layer.anchor) && layer.inside(target)));
  }, [anchor, floating.refs.floating]);
  const close = useCallback((restoreFocus: boolean) => {
    latest.current.onOpenChange(false);
    const control = latest.current.restoreFocusRef?.current ?? (anchor instanceof HTMLElement && anchor.matches(focusSelector) ? anchor : anchor ? overlayFocusableElements(anchor)[0] : null);
    if (restoreFocus && control?.isConnected) control.focus({ preventScroll: true });
  }, [anchor]);

  useEffect(() => {
    // Zero rects are possible while mounting; don't classify an unmeasured anchor as hidden.
    if (open && anchor && floating.middlewareData.hide?.referenceHidden && anchor.getClientRects().length > 0) close(false);
  }, [open, anchor, floating.middlewareData.hide?.referenceHidden, close]);

  useEffect(() => {
    const popup = floating.elements.floating;
    if (!open || !anchor || !popup) return;
    const owner = anchor.ownerDocument;
    const stack = stacks.get(owner) ?? [];
    if (!stacks.has(owner)) stacks.set(owner, stack);
    const entry: LayerEntry = { anchor, floating: popup, inside: isInside, dismiss: close };
    stack.push(entry);
    const top = () => stack.at(-1) === entry;
    let composing = false;
    function outside(event: PointerEvent) {
      if (!event.composedPath().some(isInside)) close(false);
    }
    function focus(event: FocusEvent) {
      if (manageFocus && top() && !event.composedPath().some(isInside)) close(false);
    }
    function compositionStart() { composing = true; }
    function compositionEnd() { composing = false; }
    function key(event: KeyboardEvent) {
      if (!top() || event.defaultPrevented) return;
      const ime = composing || event.isComposing || event.keyCode === 229;
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!ime) { event.preventDefault(); close(true); }
        return;
      }
      if (ime || !manageFocus || event.key !== "Tab") return;
      const controls = overlayFocusableElements(popup!);
      const target = event.composedPath()[0];
      if (!event.shiftKey && anchor!.contains(target as Node) && controls[0]) {
        event.preventDefault(); controls[0].focus();
      } else if (event.shiftKey && target === controls[0]) {
        event.preventDefault(); close(true);
      } else if (!event.shiftKey && target === controls.at(-1)) {
        const scope = anchor!.getRootNode() as Document | ShadowRoot;
        const all = overlayFocusableElements(scope).filter((element) => !popup!.contains(element));
        const lastAnchor = anchor!.matches(focusSelector) ? anchor : overlayFocusableElements(anchor!).at(-1);
        const index = lastAnchor ? all.indexOf(lastAnchor as HTMLElement) : -1;
        const next = index >= 0 ? all[index + 1] : null;
        if (next) { event.preventDefault(); next.focus(); }
        close(false);
      } else if (event.shiftKey && anchor!.contains(target as Node)) close(false);
    }
    owner.addEventListener("pointerdown", outside, true);
    owner.addEventListener("focusin", focus, true);
    owner.addEventListener("keydown", key, true);
    owner.addEventListener("compositionstart", compositionStart, true);
    owner.addEventListener("compositionend", compositionEnd, true);
    // A detached or hidden reference must not leave an orphaned portal behind.
    const observer = new MutationObserver(() => { if (!anchor!.isConnected) close(false); });
    observer.observe(owner, { childList: true, subtree: true });
    const root = anchor.getRootNode();
    if (root instanceof ShadowRoot) observer.observe(root, { childList: true, subtree: true });
    const viewport = owner.defaultView?.visualViewport;
    viewport?.addEventListener("resize", floating.update);
    viewport?.addEventListener("scroll", floating.update);
    return () => {
      stack.splice(stack.indexOf(entry), 1);
      owner.removeEventListener("pointerdown", outside, true);
      owner.removeEventListener("focusin", focus, true);
      owner.removeEventListener("keydown", key, true);
      owner.removeEventListener("compositionstart", compositionStart, true);
      owner.removeEventListener("compositionend", compositionEnd, true);
      observer.disconnect();
      viewport?.removeEventListener("resize", floating.update);
      viewport?.removeEventListener("scroll", floating.update);
    };
  }, [open, anchor, floating.elements.floating, floating.update, isInside, close, manageFocus]);

  const floatingStyles: CSSProperties = {
    ...floating.floatingStyles, right: "auto", bottom: "auto",
    visibility: floating.isPositioned ? "visible" : "hidden",
    pointerEvents: "auto", overflow: "auto", zIndex: 1
  };
  return { refs: floating.refs, elements: floating.elements, floatingStyles, portalTarget, id, close, isInside };
}
