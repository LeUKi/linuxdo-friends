import { useEffect, useId, useRef, useState } from "react";
import {
  isValidTimedActivityRefreshIntervalMinutes,
  TIMED_ACTIVITY_REFRESH_INTERVAL_MINUTES_MAX,
  TIMED_ACTIVITY_REFRESH_INTERVAL_MINUTES_MIN
} from "../shared/settingsLimits";

type IntervalUnit = "seconds" | "minutes";

function displayInterval(minutes: number) {
  const unit: IntervalUnit = Number.isInteger(minutes) ? "minutes" : "seconds";
  return { unit, value: String(unit === "seconds" ? minutes * 60 : minutes) };
}

export function DredgeIntervalInput({
  minutes,
  onSave
}: {
  minutes: number;
  onSave: (minutes: number) => Promise<void>;
}) {
  const [draft, setDraft] = useState(() => displayInterval(minutes));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const savedMinutes = useRef(minutes);
  const id = useId();
  useEffect(() => {
    savedMinutes.current = minutes;
    setDraft(displayInterval(minutes));
    setError(undefined);
  }, [minutes]);

  const draftMinutes = draft.value.trim() ? Number(draft.value) / (draft.unit === "seconds" ? 60 : 1) : NaN;
  const valid = isValidTimedActivityRefreshIntervalMinutes(draftMinutes);
  const showWarning = (valid ? draftMinutes : minutes) < 1;

  async function save() {
    if (savingRef.current) return;
    if (!valid) {
      setError(draft.value.trim() ? "请输入 10 秒至 720 分钟之间的间隔。" : "请填写打捞间隔。");
      return;
    }
    setError(undefined);
    if (draftMinutes === savedMinutes.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await onSave(draftMinutes);
      savedMinutes.current = draftMinutes;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存失败，请重试。");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="settings-setting-row timed-setting-row dredge-interval-row">
      <div>
        <strong>打捞间隔</strong>
        <span id={`${id}-help`}>10 秒至 720 分钟，每轮完成后开始计时。</span>
      </div>
      <div className="dredge-interval-field">
        <div className="dredge-interval-controls">
          <input
            className="timed-interval-input"
            type="number"
            min={draft.unit === "seconds" ? 10 : TIMED_ACTIVITY_REFRESH_INTERVAL_MINUTES_MIN}
            max={draft.unit === "seconds" ? TIMED_ACTIVITY_REFRESH_INTERVAL_MINUTES_MAX * 60 : TIMED_ACTIVITY_REFRESH_INTERVAL_MINUTES_MAX}
            step="any"
            value={draft.value}
            disabled={saving}
            aria-label="打捞间隔数值"
            aria-invalid={Boolean(error)}
            aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}${showWarning ? ` ${id}-warning` : ""}`}
            onChange={(event) => {
              setDraft({ ...draft, value: event.currentTarget.value });
              setError(undefined);
            }}
            onBlur={() => void save()}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void save();
              }
            }}
          />
          <select
            aria-label="打捞间隔单位"
            value={draft.unit}
            disabled={saving}
            onChange={(event) => {
              const unit = event.currentTarget.value as IntervalUnit;
              setDraft({
                unit,
                value: Number.isFinite(draftMinutes) ? String(draftMinutes * (unit === "seconds" ? 60 : 1)) : draft.value
              });
            }}
          >
            <option value="seconds">秒</option>
            <option value="minutes">分钟</option>
          </select>
        </div>
        {error && <p className="dredge-interval-error" id={`${id}-error`} role="alert">{error}</p>}
      </div>
      {showWarning && <p className="refresh-menu-warning dredge-interval-warning" id={`${id}-warning`}>打捞间隔小于 1 分钟，请求过于频繁，可能更容易触发网站验证或限流。</p>}
    </div>
  );
}
