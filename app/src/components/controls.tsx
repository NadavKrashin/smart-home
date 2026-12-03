// The small set of controls the app is built from: a switch, a slider, a
// stepper and a segmented choice. They know nothing about Home Assistant.

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

/**
 * A number the user is changing.
 *
 * Shows their value at once, sends it at most every `wait` ms while they keep
 * going (so a dragged slider does not flood the hub), and goes back to the
 * real value once the hub reports the same number, or after a few seconds if
 * it never does.
 */
export function useDraft(
  actual: number | null,
  send: (value: number) => void,
  wait = 250,
): [number | null, (value: number, final?: boolean) => void] {
  const [draft, setDraft] = useState<number | null>(null);
  const timing = useRef({
    send: undefined as ReturnType<typeof setTimeout> | undefined,
    release: undefined as ReturnType<typeof setTimeout> | undefined,
    lastTime: 0,
    lastValue: null as number | null,
  });

  useEffect(() => {
    if (draft !== null && draft === actual && timing.current.lastValue === draft) setDraft(null);
  }, [actual, draft]);

  useEffect(
    () => () => {
      clearTimeout(timing.current.send);
      clearTimeout(timing.current.release);
    },
    [],
  );

  const set = (value: number, final = true) => {
    const t = timing.current;
    setDraft(value);
    clearTimeout(t.release);
    t.release = setTimeout(() => setDraft(null), 4000);
    clearTimeout(t.send);
    const flush = () => {
      if (t.lastValue === value) return;
      t.lastTime = Date.now();
      t.lastValue = value;
      send(value);
    };
    const due = t.lastTime + wait - Date.now();
    if (final || due <= 0) flush();
    else t.send = setTimeout(flush, due);
  };

  // A change made elsewhere (a scene, a button) must be sendable again later.
  if (draft === null) timing.current.lastValue = null;

  return [draft ?? actual, set];
}

export function Toggle({
  on,
  label,
  disabled,
  onChange,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      class="toggle"
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
    >
      <span class="toggle-knob" />
    </button>
  );
}

export function Slider({
  label,
  kind,
  value,
  min,
  max,
  step = 1,
  disabled,
  describe,
  onChange,
}: {
  /** Shown beside the track and read by screen readers. */
  label: string;
  kind: "brightness" | "warmth" | "position";
  value: number | null;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  /** The value in words, for screen readers ("40%"). */
  describe: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const [shown, set] = useDraft(value, onChange);
  const current = Math.min(max, Math.max(min, shown ?? min));
  const fill = max > min ? ((current - min) / (max - min)) * 100 : 0;
  return (
    <label class="slider" data-kind={kind}>
      <span class="slider-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={current}
        disabled={disabled}
        aria-valuetext={describe(current)}
        style={{ "--fill": `${fill}%` }}
        onInput={(event) => set(Number(event.currentTarget.value), false)}
        onChange={(event) => set(Number(event.currentTarget.value), true)}
      />
    </label>
  );
}

export function Stepper({
  label,
  value,
  disabled,
  lower,
  higher,
  next,
  describe,
  onChange,
}: {
  label: string;
  value: number | null;
  disabled?: boolean;
  /** Names of the two buttons ("Cooler", "Warmer"). */
  lower: string;
  higher: string;
  /** The value one step down (-1) or up (+1) from `from`. */
  next: (from: number, direction: 1 | -1) => number;
  describe: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const [shown, set] = useDraft(value, onChange, 600);
  const step = (direction: 1 | -1) => {
    if (shown !== null) set(next(shown, direction), false);
  };
  const stuck = (direction: 1 | -1) => shown === null || next(shown, direction) === shown;
  return (
    <div class="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={lower} disabled={disabled || stuck(-1)} onClick={() => step(-1)}>
        −
      </button>
      <output aria-live="polite">{shown === null ? "–" : describe(shown)}</output>
      <button type="button" aria-label={higher} disabled={disabled || stuck(1)} onClick={() => step(1)}>
        +
      </button>
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <div class="segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          disabled={disabled}
          onClick={() => option.value !== value && onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A small text button for a row or a group heading. */
export function Action({
  children,
  disabled,
  onClick,
}: {
  children: ComponentChildren;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button class="action" type="button" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
