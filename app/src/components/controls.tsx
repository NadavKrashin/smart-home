// The small set of controls the app is built from: a switch, a slider, a
// stepper and a segmented choice. They know nothing about Home Assistant.

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Draft, type DraftOptions } from "../draft";

/**
 * A value the user is changing: shows theirs at once, sends it to the hub with
 * the timing in `options`, and goes back to the real value once the hub
 * confirms it, the send fails, or a few seconds pass (see draft.ts).
 *
 * Returns what to show and the function to call with the user's choice;
 * `final` (finger lifted) sends without waiting.
 */
export function useDraft<T>(
  actual: T | null,
  send: (value: T) => Promise<boolean>,
  options?: Partial<DraftOptions>,
): [T | null, (value: T, final?: boolean) => void] {
  const [shown, setShown] = useState<T | null>(null);
  // The latest `send`, without rebuilding the draft on every render.
  const latestSend = useRef(send);
  useEffect(() => {
    latestSend.current = send;
  });
  // Created once per control; `options` are read when it is.
  const [draft] = useState(() => new Draft<T>((value) => latestSend.current(value), setShown, options));

  useEffect(() => draft.confirm(actual), [draft, actual]);
  // Leaving (the sheet closes): a value still waiting is sent, not dropped.
  useEffect(() => () => draft.dispose(), [draft]);

  return [shown ?? actual, draft.set];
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

/** A change the user made. Resolves to false if it could not be carried out. */
type Send<T> = (value: T) => Promise<boolean>;

// How each control paces what it sends (see DraftOptions).
/** A dragged slider: the lamp follows the finger, a few times a second. */
const SLIDER_DRAFT = { wait: 250, leading: true } as const;
/** Taps on − and +: one command once the tapping stops, not one per tap. */
const STEPPER_DRAFT = { wait: 600, leading: false } as const;

export function Slider({
  label,
  name,
  kind,
  value,
  min,
  max,
  step = 1,
  disabled,
  describe,
  onChange,
}: {
  /** Shown beside the track. */
  label: string;
  /** What a screen reader calls it: say whose it is ("Pendant brightness"). */
  name: string;
  kind: "brightness" | "warmth" | "position";
  value: number | null;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  /** The value in words, for screen readers ("40%"). */
  describe: (value: number) => string;
  onChange: Send<number>;
}) {
  const [shown, set] = useDraft(value, onChange, SLIDER_DRAFT);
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
        aria-label={name}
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
  onChange: Send<number>;
}) {
  const [shown, set] = useDraft(value, onChange, STEPPER_DRAFT);
  const step = (direction: 1 | -1) => {
    if (shown !== null) set(next(shown, direction));
  };
  const stuck = (direction: 1 | -1) => shown === null || next(shown, direction) === shown;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset brings a box and a legend; this is two buttons and a number under one name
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
        // biome-ignore lint/a11y/useSemanticElements: styled as one bar; a native radio would need a hidden input and a label for the same result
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
