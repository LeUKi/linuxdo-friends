import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ActivityItem, AppState, DredgeRule } from "../shared/types";
import {
  searchableTextForActivity,
  type ExpressionTrace,
  type ExpressionValue,
} from "../domain/dredgeExpression";
import { dredgeExpressionFieldView } from "../domain/dredgeExpressionContext";
import { ALL_ACTIVITY_KINDS } from "../domain/friends";
import {
  buildRuleTestSamples,
  createManualRuleTestActivity,
  type ManualRuleTestInput,
  type RuleTestSample,
} from "../domain/dredgeRuleTest";
import type { DredgeRuleConditionResult } from "../domain/laoFinds";
import { kindText } from "./activityKinds";
import { DredgeRuleTestRunner } from "./dredgeRuleTestClient";

export interface DredgeRuleTesterProps {
  state: AppState;
  rule: Pick<DredgeRule, "usernames" | "cases" | "enabled" | "mode">;
  valid: boolean;
  revision?: number;
}

export function DredgeRuleTester(props: DredgeRuleTesterProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="dredge-rule-tester">
      <details open={open}>
        <summary
          className="dredge-rule-tester-toggle"
          aria-controls={id}
          onClick={(event) => {
            event.preventDefault();
            setOpen((value) => !value);
          }}
        >
          用一条动态验证
        </summary>
        <div id={id}>
          <RuleTestPanel {...props} active={open} />
        </div>
      </details>
    </section>
  );
}

function RuleTestPanel({
  state,
  rule,
  valid,
  revision,
  active,
}: DredgeRuleTesterProps & { active: boolean }) {
  const samples = useMemo(
    () => buildRuleTestSamples(state),
    [state.activity, state.laoFindsItems],
  );
  const [source, setSource] = useState<"existing" | "manual">(() =>
    samples.length ? "existing" : "manual",
  );
  // Clone on selection, never when live storage publishes a new activity version.
  const [selected, setSelected] = useState<RuleTestSample | null>(() =>
    samples[0] ? structuredClone(samples[0]) : null,
  );
  const [changingSample, setChangingSample] = useState(false);
  const [manual, setManual] = useState<ManualRuleTestInput>(() => ({
    username: rule.usernames === "all" ? "" : (rule.usernames[0] ?? ""),
    kind: rule.cases[0]?.kind ?? "reply",
    topicId: "",
    title: "",
    excerpt: "",
    boostText: "",
    reactionValue: "",
  }));
  const [result, setResult] = useState<{
    key: string;
    itemKind: ActivityItem["kind"];
    value: DredgeRuleConditionResult;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const runner = useRef<DredgeRuleTestRunner | null>(null);
  const sequence = useRef(0);
  const manualResult = createManualRuleTestActivity(manual);
  const item =
    source === "existing"
      ? selected?.item
      : manualResult.ok
        ? manualResult.item
        : undefined;
  const identity = JSON.stringify({
    rule,
    valid,
    revision,
    source,
    sample: source === "existing" ? selected : manual,
  });
  const latestIdentity = useRef(identity);
  latestIdentity.current = identity;
  useEffect(() => {
    sequence.current += 1;
    runner.current?.cancel();
    setPending(false);
    setError("");
  }, [identity]);
  useEffect(() => {
    if (!active) cancel();
  }, [active]);
  useEffect(
    () => () => {
      sequence.current += 1;
      runner.current?.cancel();
    },
    [],
  );

  const test = async () => {
    if (!valid) return;
    if (!item) {
      setError(
        source === "manual" && !manualResult.ok
          ? manualResult.error
          : "请选择一条样例动态。",
      );
      return;
    }
    const current = ++sequence.current;
    runner.current ??= new DredgeRuleTestRunner();
    setError("");
    setPending(true);
    try {
      const value = await runner.current.run(rule, item);
      if (current === sequence.current && identity === latestIdentity.current)
        setResult({ key: identity, itemKind: item.kind, value });
    } catch (reason) {
      if (
        current === sequence.current &&
        identity === latestIdentity.current &&
        !(reason instanceof DOMException && reason.name === "AbortError")
      ) {
        setError(reason instanceof Error ? reason.message : "本地测试失败。");
      }
    } finally {
      if (current === sequence.current) setPending(false);
    }
  };
  const cancel = () => {
    sequence.current += 1;
    runner.current?.cancel();
    setPending(false);
  };
  const stale = result !== null && result.key !== identity;
  return (
    <div className="dredge-rule-test-panel">
      <p className="dredge-rule-test-note">
        仅使用本地样例检查当前条件，不抓取动态或改变收录。最终收录还受其他规则、屏蔽优先、启停和打捞起点限制。
      </p>
      <div className="dredge-rule-test-source">
        <span>样例来源</span>
        <div className="dredge-segmented" role="group" aria-label="样例来源">
          {([
            ["existing", "已有动态"],
            ["manual", "手填样例"],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={source === value}
              onClick={() => setSource(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {source === "existing" ? (
        <>
          {selected ? (
            <SelectedSampleCard
              sample={selected}
              onChange={() => setChangingSample((value) => !value)}
              expanded={changingSample}
            />
          ) : null}
          {changingSample || !selected ? (
            <SampleList
              samples={samples}
              selectedId={selected?.item.id}
              onSelect={(sample) => {
                setSelected(structuredClone(sample));
                setChangingSample(false);
              }}
            />
          ) : null}
        </>
      ) : (
        <ManualSample value={manual} onChange={setManual} />
      )}
      {item ? (
        <details className="dredge-rule-test-all-text">
          <summary>查看 allText() 实际文本</summary>
          <pre>{searchableTextForActivity(item) || "（空字符串）"}</pre>
        </details>
      ) : null}
      <div className="dredge-rule-test-actions">
        <button
          type="button"
          disabled={!valid || pending}
          onClick={() => {
            void test();
          }}
        >
          {pending ? "验证中…" : "开始验证"}
        </button>
        {pending ? (
          <button type="button" onClick={cancel}>
            取消验证
          </button>
        ) : null}
        {!valid ? <span>请先补全当前条件。</span> : null}
      </div>
      {error ? (
        <p className="dredge-rule-test-error" role="alert">
          {error}
        </p>
      ) : null}
      {!rule.enabled ? (
        <p className="dredge-rule-test-note">
          此规则已停用，运行时不生效；仍可测试条件。
        </p>
      ) : null}
      <p className="dredge-rule-test-note">
        命中后的作用：{rule.mode === "allow" ? "允许收录" : "屏蔽收录"}。
      </p>
      {result ? (
        <div
          className={`dredge-rule-test-result${stale ? " is-stale" : ""}`}
          aria-live="polite"
        >
          {stale ? (
            <p className="dredge-rule-test-stale">结果已过期，请重新测试。</p>
          ) : null}
          <strong>
            {result.value.matches ? "符合当前规则条件" : "不符合当前规则条件"}
          </strong>
          <ul className="dredge-rule-test-scope">
            <li>用户范围：{result.value.userMatches ? "符合" : "不符合"}</li>
            <li>
              {kindText(result.itemKind)}条件组：
              {result.value.kindMatches ? "已配置" : "未配置"}
            </li>
          </ul>
          <RuleTestReason result={result.value} itemKindLabel={kindText(result.itemKind)} />
          <CaseResults results={result.value.caseResults} />
        </div>
      ) : null}
    </div>
  );
}

const SAMPLE_ROW_HEIGHT = 72;
function SelectedSampleCard({
  sample,
  expanded,
  onChange,
}: {
  sample: RuleTestSample;
  expanded: boolean;
  onChange: () => void;
}) {
  return (
    <div className="dredge-rule-test-snapshot">
      <div>
        <strong>已选样例快照</strong>
        <span>
          {kindText(sample.item.kind)} · {sample.item.username} ·{" "}
          {sample.item.topicTitle || sample.item.title || "无标题"}
        </span>
        <span>{sample.item.excerpt || "无摘要"}</span>
      </div>
      <button type="button" onClick={onChange}>
        {expanded ? "收起列表" : "更换动态"}
      </button>
    </div>
  );
}

function SampleList({
  samples,
  selectedId,
  onSelect,
}: {
  samples: RuleTestSample[];
  selectedId?: string;
  onSelect: (sample: RuleTestSample) => void;
}) {
  const [query, setQuery] = useState("");
  const [scrollTop, setScrollTop] = useState(0);
  const [active, setActive] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const id = useId();
  const filtered = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return samples.filter(
      ({ item }) =>
        !search ||
        [
          item.username,
          item.actorUsername,
          item.topicTitle,
          item.title,
          item.excerpt,
          kindText(item.kind),
        ]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(search),
    );
  }, [samples, query]);
  const index = Math.min(active, Math.max(0, filtered.length - 1));
  const start = Math.min(
    Math.max(0, filtered.length - 1),
    Math.max(0, Math.floor(scrollTop / SAMPLE_ROW_HEIGHT) - 2),
  );
  const end = Math.min(filtered.length, start + 8);
  const move = (next: number) => {
    const position = Math.min(Math.max(next, 0), filtered.length - 1);
    setActive(position);
    if (viewport.current) {
      const top = position * SAMPLE_ROW_HEIGHT;
      if (top < viewport.current.scrollTop) viewport.current.scrollTop = top;
      else if (top + SAMPLE_ROW_HEIGHT > viewport.current.scrollTop + 216)
        viewport.current.scrollTop = top + SAMPLE_ROW_HEIGHT - 216;
      setScrollTop(viewport.current.scrollTop);
    }
  };
  return (
    <div className="dredge-rule-test-samples">
      <input
        aria-label="搜索样例动态"
        type="search"
        value={query}
        placeholder="搜索用户、标题或摘要"
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setScrollTop(0);
          if (viewport.current) viewport.current.scrollTop = 0;
        }}
      />
      <div
        ref={viewport}
        className="dredge-rule-test-sample-list"
        role="listbox"
        aria-label="已有动态样例"
        tabIndex={0}
        aria-activedescendant={
          filtered[index] && index >= start && index < end
            ? `${id}-${index}`
            : undefined
        }
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || filtered.length === 0) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            move(index + (event.key === "ArrowDown" ? 1 : -1));
          }
          if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            move(event.key === "Home" ? 0 : filtered.length - 1);
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect(filtered[index]);
          }
        }}
      >
        {filtered.length ? (
          <div
            className="dredge-rule-test-sample-space"
            style={{ height: filtered.length * SAMPLE_ROW_HEIGHT }}
          >
            {filtered.slice(start, end).map((sample, offset) => (
              <div
                id={`${id}-${start + offset}`}
                key={sample.item.id}
                role="option"
                aria-selected={sample.item.id === selectedId}
                aria-posinset={start + offset + 1}
                aria-setsize={filtered.length}
                className={`dredge-rule-test-sample${start + offset === index ? " is-active" : ""}`}
                style={{
                  top: (start + offset) * SAMPLE_ROW_HEIGHT,
                  height: SAMPLE_ROW_HEIGHT,
                }}
                onClick={() => {
                  setActive(start + offset);
                  onSelect(sample);
                  viewport.current?.focus();
                }}
              >
                <span>
                  {kindText(sample.item.kind)} · {sample.item.username} ·{" "}
                  {sample.source === "activity" ? "活动缓存" : "已收录"}
                </span>
                <strong>
                  {sample.item.topicTitle || sample.item.title || "无标题"}
                </strong>
                <time>{sample.item.occurredAt || sample.refreshedAt}</time>
              </div>
            ))}
          </div>
        ) : (
          <p className="dredge-rule-test-note">
            {samples.length
              ? "没有匹配的动态。"
              : "暂无本地动态，可切换为手填样例。"}
          </p>
        )}
      </div>
    </div>
  );
}

function ManualSample({
  value,
  onChange,
}: {
  value: ManualRuleTestInput;
  onChange: (value: ManualRuleTestInput) => void;
}) {
  const field = (
    key: Exclude<keyof ManualRuleTestInput, "kind">,
    label: string,
    placeholder?: string,
  ) => (
    <label>
      {label}
      <input
        aria-label={`样例${label}`}
        value={value[key]}
        placeholder={placeholder}
        inputMode={key === "topicId" ? "numeric" : undefined}
        onChange={(event) => onChange({ ...value, [key]: event.target.value })}
      />
    </label>
  );
  return (
    <div className="dredge-rule-test-manual">
      {field("username", "用户", "用户名")}
      <label>
        动态类型
        <select
          aria-label="样例动态类型"
          value={value.kind}
          onChange={(event) =>
            onChange({
              ...value,
              kind: event.target.value as ManualRuleTestInput["kind"],
            })
          }
        >
          {ALL_ACTIVITY_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kindText(kind)}
            </option>
          ))}
        </select>
      </label>
      {field("topicId", "帖子 ID", "留空表示没有帖子 ID")}
      {field("title", "主题标题")}
      <label className="dredge-rule-test-wide">
        {dredgeExpressionFieldView("text", value.kind).label}
        <textarea
          aria-label={`样例${dredgeExpressionFieldView("text", value.kind).label}`}
          value={value.excerpt}
          onChange={(event) =>
            onChange({ ...value, excerpt: event.target.value })
          }
          rows={2}
        />
      </label>
      {value.kind === "boost" ? field("boostText", "Boost 附言") : null}
      {value.kind === "reaction"
        ? field("reactionValue", "回应表情", "原始名称，例如 hugs")
        : null}
    </div>
  );
}

function CaseResults({
  results,
}: {
  results: DredgeRuleConditionResult["caseResults"];
}) {
  if (!results.length) return null;
  return (
    <div className="dredge-rule-test-cases">
      <ol>
        {results.map((entry, index) => (
          <li key={entry.caseId}>
            <strong>
              第 {index + 1} 个{kindText(entry.kind)}条件组：
            </strong>
            <span>
              {entry.skipped
                ? "未检查"
                : entry.matches
                  ? "符合"
                  : entry.expressionResult === null
                    ? "匹配全部"
                    : "不符合"}
            </span>
            {entry.trace ? (
              <details>
                <summary>执行轨迹和函数值</summary>
                <TraceNode trace={entry.trace} caseKind={entry.kind} />
              </details>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}

function RuleTestReason({
  result,
  itemKindLabel,
}: {
  result: DredgeRuleConditionResult;
  itemKindLabel?: string;
}) {
  if (!result.userMatches) return <p>样例用户不在当前来源范围内。</p>;
  if (!result.kindMatches) return <p>本规则未配置{itemKindLabel ?? "此类型"}条件组。</p>;
  if (result.matches) return <p>至少一个{itemKindLabel ?? "同类型"}条件组符合。</p>;
  if (result.expressionResult === null) return <p>此类型没有额外内容条件。</p>;
  return <p>同类型条件组均不符合。</p>;
}

function TraceNode({
  trace,
  caseKind,
  root = false,
}: {
  trace: ExpressionTrace;
  caseKind: DredgeRuleConditionResult["caseResults"][number]["kind"];
  root?: boolean;
}) {
  const node = trace.node;
  const label = root
    ? "任一匹配分支"
    : node.type === "all"
      ? "全部满足"
      : node.type === "any"
        ? "任意满足"
        : node.type === "not"
          ? "取反"
          : node.type === "compare"
            ? `比较 ${node.operator}`
            : node.type === "call"
              ? dredgeExpressionFieldView(node.name, caseKind).label
              : "固定值";
  const status =
    trace.status === "skipped"
      ? "未检查"
      : typeof trace.value === "boolean"
        ? `${trace.value ? "符合" : "不符合"}（${typedValue(trace.value)}）`
        : typedValue(trace.value!);
  const summary = (
    <>
      <span>{label}</span>
      <span className="dredge-rule-test-trace-value">{status}</span>
    </>
  );
  return (
    <div
      className={`dredge-rule-test-trace ${trace.status === "skipped" ? "is-skipped" : ""}`}
    >
      {trace.children.length ? (
        <details
          open={
            root ||
            node.type === "all" ||
            node.type === "any" ||
            node.type === "not"
          }
        >
          <summary>{summary}</summary>
          <div className="dredge-rule-test-trace-children">
            {trace.children.map((child, index) => (
              <TraceNode key={index} trace={child} caseKind={caseKind} />
            ))}
          </div>
        </details>
      ) : (
        <div className="dredge-rule-test-trace-leaf">{summary}</div>
      )}
    </div>
  );
}

function typedValue(value: ExpressionValue): string {
  return value === null
    ? "空值：null"
    : typeof value === "string"
      ? `文本：${JSON.stringify(value)}`
      : typeof value === "number"
        ? `数字：${value}`
        : `布尔值：${value}`;
}
