import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Annotation, Compartment, EditorState, Prec, StateEffect, StateField, Transaction } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, placeholder, showTooltip, tooltips, type Tooltip, type ViewUpdate } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, completionStatus, closeCompletion, snippetCompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { bracketMatching, HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { linter, lintGutter } from "@codemirror/lint";
import { DREDGE_FUNCTIONS, parseDredgeExpression, tokenizeDredgeExpression } from "../domain/dredgeExpression";
import { dredgeExpressionFieldView, ordinaryDredgeExpressionFields } from "../domain/dredgeExpressionContext";
import { ALL_ACTIVITY_KINDS } from "../domain/friends";
import type { ActivityRefreshKind } from "../shared/types";
import { kindText } from "./activityKinds";
import type { DredgeEmojiEntry } from "./DredgeExpressionEditor";
import { createPortal } from "react-dom";
import { EmojiPickerPanel, type EmojiPickerHandle } from "./EmojiPickerPanel";
import { emojiStringContext, emojiStringReplacement, type EmojiStringContext } from "./emojiExpressionContext";
import type { EmojiPickerDirection } from "./emojiPickerLayout";
import { useOverlayTarget } from "./FloatingLayer";

const expressionLanguage = StreamLanguage.define({
  name: "dredge-expression",
  startState: () => ({ tokens: [] as ReturnType<typeof tokenizeDredgeExpression>, index: 0 }),
  token(stream, state) {
    if (stream.sol()) {
      state.tokens = tokenizeDredgeExpression(stream.string);
      state.index = 0;
    }
    const token = state.tokens[state.index++];
    if (!token) { stream.skipToEnd(); return null; }
    stream.pos = token.to;
    if (token.kind === "whitespace" || token.kind === "newline") return null;
    if (token.kind === "identifier") return "variableName.function";
    if (token.kind === "boolean") return "bool";
    return token.kind;
  },
  languageData: { closeBrackets: { brackets: ["(", '"'] } }
});
const syntaxColors = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.function(tags.variableName), class: "dredge-token-identifier" },
  { tag: tags.string, class: "dredge-token-string" },
  { tag: tags.number, class: "dredge-token-number" },
  { tag: tags.bool, class: "dredge-token-boolean" },
  { tag: tags.null, class: "dredge-token-null" },
  { tag: tags.operator, class: "dredge-token-operator" },
  { tag: tags.punctuation, class: "dredge-token-punctuation" },
  { tag: tags.invalid, class: "dredge-token-invalid" }
]));

export function dredgeCompletions(context: CompletionContext, _entries: DredgeEmojiEntry[] = [], caseKind?: ActivityRefreshKind): CompletionResult | null {
  if (emojiStringContext(context.state.doc.toString(), context.pos)) return null;
  const before = context.state.sliceDoc(0, context.pos);
  const comparison = /\bkind\(\)\s*(?:===|!==|==|!=)\s*"([^"\n]*)$/.exec(before);
  if (comparison) {
    const quoteAfter = context.state.sliceDoc(context.pos, context.pos + 1) === '"';
    return { from: context.pos - comparison[1].length, options: ALL_ACTIVITY_KINDS.map((kind) => ({ label: kind, detail: kindText(kind), type: "enum", apply: `${kind}${quoteAfter ? "" : '"'}` })), validFor: /^[^"\n]*$/ };
  }
  const flags = /\bmatch\([^\n]*,\s*"[^"\n]*",\s*"([^"\n]*)$/.exec(before);
  if (flags) return { from: context.pos - flags[1].length, options: ["i", "im", "is", "iu", "imsu"].map((flag) => ({ label: flag, detail: "正则标志", type: "text" })), validFor: /^[imsu]*$/ };
  const word = context.matchBefore(/[A-Za-z][A-Za-z0-9]*/);
  if (!word && !context.explicit) return null;
  // Do not offer function calls inside ordinary string literals.
  const last = tokenizeDredgeExpression(before).at(-1);
  if (last?.kind === "string" || (last?.kind === "invalid" && last.text.startsWith('"'))) return null;
  return {
    from: word?.from ?? context.pos,
    options: [
      ...ordinaryDredgeExpressionFields(caseKind).map((field) => DREDGE_FUNCTIONS.find((entry) => entry.name === field.name)!).filter(Boolean),
      ...DREDGE_FUNCTIONS.filter((entry) => entry.parameters.length || !ordinaryDredgeExpressionFields(caseKind).some((field) => field.name === entry.name))
    ].map((entry) => {
      const template = entry.name === "contain" ? 'contain(${text()}, "${关键词}")' : entry.name === "match" ? 'match(${text()}, "${正则}")' : `${entry.name}()`;
      const view = dredgeExpressionFieldView(entry.name, caseKind);
      return snippetCompletion(template, {
        label: `${entry.name}()`, type: "function", detail: `${view.label} → ${entry.returnType}`,
        info: `${view.description}\n${entry.name}(${entry.parameters.map((parameter) => `${parameter.name}${parameter.optional ? "?" : ""}: ${parameter.type}`).join(", ")})`
      });
    }),
    validFor: /^[A-Za-z][A-Za-z0-9]*$/
  };
}

interface EmojiTooltipState { context: EmojiStringContext | null; open: boolean; navigating: boolean; activeId?: string; gridId?: string }
const emojiActiveDescendant = StateEffect.define<{ activeId?: string; gridId: string }>();
const emojiTooltipAction = StateEffect.define<"open" | "navigate" | "close">();
const contextForState = (state: EditorState) => state.readOnly || state.selection.ranges.length !== 1 || !state.selection.main.empty ? null : emojiStringContext(state.doc.toString(), state.selection.main.head);

export function DredgeExpressionCodeEditor({ value, onChange, readOnly = false, emojiEntries = [], caseKind }: {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  emojiEntries?: DredgeEmojiEntry[];
  caseKind?: ActivityRefreshKind;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [hostElement, setHostElement] = useState<HTMLDivElement | null>(null);
  const tooltipParent = useOverlayTarget(hostElement);
  const editor = useRef<EditorView | null>(null);
  const picker = useRef<EmojiPickerHandle>(null);
  const [tooltip, setTooltip] = useState<{ dom: HTMLElement; context: EmojiStringContext } | null>(null);
  const callbacks = useRef({ onChange, emojiEntries, caseKind });
  callbacks.current = { onChange, emojiEntries, caseKind };
  const compartment = useMemo(() => new Compartment(), []);
  const diagnostics = useMemo(() => parseDredgeExpression(value).diagnostics, [value]);
  const initialValue = useRef(value);
  const initialReadOnly = useRef(readOnly);
  const composing = useRef(false);

  const activeDescendant = useCallback((activeId: string | undefined, gridId: string) => { editor.current?.dispatch({ effects: emojiActiveDescendant.of({ activeId, gridId }) }); }, []);
  const setHostRef = useCallback((element: HTMLDivElement | null) => {
    host.current = element;
    setHostElement(element);
  }, []);

  const chooseEmoji = (name: string) => {
    const view = editor.current;
    if (!view || view.composing || composing.current) return;
    const context = contextForState(view.state);
    if (!context) return;
    const change = emojiStringReplacement(context, name);
    view.dispatch({ changes: change, selection: { anchor: change.from + change.insert.length }, effects: emojiTooltipAction.of("close"), annotations: [Transaction.userEvent.of("input.complete"), isolateHistory.of("full")] });
    view.focus();
  };
  const chooseRef = useRef(chooseEmoji);
  chooseRef.current = chooseEmoji;

  useEffect(() => {
    if (!host.current || !tooltipParent) return;
    let externalUpdate = false;
    let destroyed = false;
    let emojiTooltipDom: HTMLElement | null = null;
    let field: StateField<EmojiTooltipState>;
    const createTooltip: Tooltip["create"] = (view) => {
      const dom = document.createElement("div");
      dom.className = "dredge-emoji-tooltip";
      emojiTooltipDom = dom;
      const update = () => {
        const state = view.state.field(field);
        if (!state.open || !state.context || destroyed) return;
        const context = state.context;
        setTooltip((previous) => previous?.dom === dom && previous.context === context ? previous : { dom, context });
      };
      return { dom, mount: update, update: (_update: ViewUpdate) => update(), destroy: () => { if (emojiTooltipDom === dom) emojiTooltipDom = null; if (!destroyed) setTooltip((previous) => previous?.dom === dom ? null : previous); } };
    };
    field = StateField.define<EmojiTooltipState>({
      create: () => ({ context: null, open: false, navigating: false }),
      update: (previous, transaction) => {
        const context = contextForState(transaction.state);
        let next = previous;
        if (!context) next = { context: null, open: false, navigating: false };
        else if (transaction.docChanged || transaction.selection) {
          next = { ...previous, context, open: transaction.docChanged || previous.context?.from !== context.from ? true : previous.open, navigating: transaction.docChanged ? false : previous.navigating };
        }
        for (const effect of transaction.effects) if (effect.is(emojiActiveDescendant)) next = { ...next, ...effect.value };
        else if (effect.is(emojiTooltipAction)) {
          next = effect.value === "close" ? { ...next, open: false, navigating: false } : { ...next, context, open: !!context, navigating: effect.value === "navigate" };
        }
        return next;
      },
      provide: (source) => [
        showTooltip.from(source, (state) => state.open && state.context ? { pos: state.context.position, end: state.context.to, create: createTooltip, above: false } : null),
        EditorView.contentAttributes.from(source, (state): Record<string, string> => state.open ? { "aria-expanded": "true", "aria-controls": state.gridId ?? "", "aria-activedescendant": state.activeId ?? "", "aria-autocomplete": "list" } : {})
      ]
    });
    const guarded = (run: (view: EditorView) => boolean) => (view: EditorView) => !view.composing && !composing.current && run(view);
    const navigate = (direction: EmojiPickerDirection) => guarded((view) => {
      const state = view.state.field(field);
      if (!state.open) return false;
      if (!state.navigating) {
        if (direction !== "down" && direction !== "up") return false;
        view.dispatch({ effects: emojiTooltipAction.of("navigate") });
        return true;
      }
      return picker.current?.move(direction) ?? false;
    });
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initialValue.current,
        extensions: [
          lineNumbers(), history(), expressionLanguage, syntaxColors, bracketMatching(), closeBrackets(), lintGutter(), EditorView.lineWrapping, field,
          tooltips({ parent: tooltipParent, tooltipSpace: (current) => {
            const owner = current.dom.ownerDocument;
            const viewport = owner.defaultView?.visualViewport;
            const left = viewport?.offsetLeft ?? 0;
            const top = viewport?.offsetTop ?? 0;
            return { left: left + 8, top: top + 8, right: left + (viewport?.width ?? owner.documentElement.clientWidth) - 8, bottom: top + (viewport?.height ?? owner.documentElement.clientHeight) - 8 };
          } }),
          placeholder('topic() == 123456 && contain(text(), "补货")'),
          EditorView.contentAttributes.of({ "aria-label": "匹配表达式代码", "aria-multiline": "true", spellcheck: "false" }),
          compartment.of([EditorState.readOnly.of(initialReadOnly.current), EditorView.editable.of(!initialReadOnly.current)]),
          Prec.highest(keymap.of([
            { key: "Ctrl-Space", run: guarded((current) => {
              if (!contextForState(current.state)) return false;
              closeCompletion(current);
              current.dispatch({ effects: emojiTooltipAction.of("navigate") });
              return true;
            }) },
            { key: "ArrowDown", run: navigate("down") }, { key: "ArrowUp", run: navigate("up") },
            { key: "ArrowLeft", run: navigate("left") }, { key: "ArrowRight", run: navigate("right") },
            { key: "Home", run: navigate("home") }, { key: "End", run: navigate("end") },
            { key: "Ctrl-Home", run: navigate("first") }, { key: "Ctrl-End", run: navigate("last") },
            { key: "PageUp", run: navigate("pageUp") }, { key: "PageDown", run: navigate("pageDown") },
            { key: "Enter", run: guarded((current) => current.state.field(field).navigating && (picker.current?.accept() ?? false)) },
            { key: "Escape", run: guarded((current) => {
              if (!current.state.field(field).open) return false;
              current.dispatch({ effects: emojiTooltipAction.of("close") });
              return true;
            }) },
            { key: "Tab", run: (current) => { if (current.state.field(field).open) current.dispatch({ effects: emojiTooltipAction.of("close") }); return false; } }
          ])),
          keymap.of([...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          autocompletion({ override: [(context) => dredgeCompletions(context, callbacks.current.emojiEntries, callbacks.current.caseKind)], activateOnTyping: true }),
          linter((current) => parseDredgeExpression(current.state.doc.toString()).diagnostics.map((error) => ({ ...error, severity: "error" as const })), { delay: 200 }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !externalUpdate) callbacks.current.onChange(update.state.doc.toString());
          }),
          Prec.highest(EditorView.domEventHandlers({
            compositionstart: () => { composing.current = true; return false; },
            compositionend: () => { composing.current = false; return false; },
            keydown: (event, current) => {
              if (event.isComposing || event.keyCode === 229) return false;
              if (event.key === "Escape" && (current.state.field(field).open || completionStatus(current.state))) event.stopPropagation();
              return false;
            },
            blur: (event, current) => {
              const target = event.relatedTarget;
              if (target instanceof Node && emojiTooltipDom?.contains(target)) return false;
              if (current.state.field(field).open) current.dispatch({ effects: emojiTooltipAction.of("close") });
              return false;
            }
          }))
        ]
      }),
      dispatch: (transaction) => {
        externalUpdate = transaction.annotation(externalChange) ?? false;
        view.update([transaction]);
        externalUpdate = false;
      }
    });
    (view.dom as HTMLElement & { __cmView?: { view: EditorView } }).__cmView = { view };
    // Leave IME key defaults to the browser while excluding them from both custom
    // and ordinary editor keymaps. Composition input events still reach CodeMirror.
    const compositionKeys = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || composing.current || view.compositionStarted) event.stopImmediatePropagation();
    };
    view.contentDOM.addEventListener("keydown", compositionKeys, true);
    editor.current = view;
    return () => {
      destroyed = true;
      delete (view.dom as HTMLElement & { __cmView?: { view: EditorView } }).__cmView;
      editor.current = null;
      view.contentDOM.removeEventListener("keydown", compositionKeys, true);
      view.destroy();
    };
  }, [compartment, tooltipParent]);

  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== value) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, annotations: externalChange.of(true) });
  }, [value]);
  useEffect(() => {
    editor.current?.dispatch({ effects: compartment.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) });
  }, [readOnly, compartment]);

  return (
    <div className="dredge-code-wrapper">
      <div className="dredge-code-editor" ref={setHostRef} />
      {tooltip ? createPortal(<EmojiPickerPanel ref={picker} entries={emojiEntries} value={tooltip.context.value} query={tooltip.context.query} onSelect={(name) => chooseRef.current(name)} readOnly={readOnly} focusMode="editor" onActiveDescendantChange={activeDescendant} />, tooltip.dom) : null}
      {diagnostics.length ? <div className="dredge-expression-errors" role="alert">{diagnostics.map((diagnostic, index) => {
        const before = value.slice(0, diagnostic.from);
        const line = before.split("\n").length;
        const column = before.length - before.lastIndexOf("\n");
        return <div key={index}>第 {line} 行，第 {column} 列：{diagnostic.message}</div>;
      })}</div> : null}
    </div>
  );
}

const externalChange = Annotation.define<boolean>();
