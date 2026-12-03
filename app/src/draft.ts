// A value the user is in the middle of changing: a dragged slider, a tapped
// stepper, a time being picked.
//
// The app shows what Home Assistant reports, never a guess. The one exception
// is the control under the user's finger: it shows their value until the hub
// confirms it, and gives it up if the hub does not. This file is that rule as
// plain timing, with no UI, so it is unit tested (draft.test.ts). `useDraft` in
// components/controls.tsx connects it to a component.

export interface DraftOptions {
  /** Milliseconds between two sends while the user keeps going. */
  wait: number;
  /**
   * true: send the first change at once, then at most every `wait` (a slider,
   * so the lamp follows the finger). false: send only once the user has paused
   * for `wait` (a stepper, so three taps are one command).
   */
  leading: boolean;
  /** Milliseconds the user's value stays on screen if the hub never confirms it. */
  hold: number;
}

export const DRAFT_DEFAULTS: DraftOptions = { wait: 250, leading: true, hold: 4000 };

type Timer = ReturnType<typeof setTimeout>;

export class Draft<T> {
  /** The user's value while it is theirs; null means "show what the hub reports". */
  value: T | null = null;

  private readonly options: DraftOptions;
  private actual: T | null = null;
  private lastSent: T | null = null;
  private lastSentAt = Number.NEGATIVE_INFINITY;
  private sendTimer: Timer | undefined;
  private holdTimer: Timer | undefined;
  private disposed = false;

  /**
   * @param send carries the value to the hub; resolves to false if that failed.
   * @param onChange called whenever `value` changes, so the UI can redraw.
   */
  constructor(
    private readonly send: (value: T) => Promise<boolean>,
    private readonly onChange: (value: T | null) => void,
    options: Partial<DraftOptions> = {},
  ) {
    this.options = { ...DRAFT_DEFAULTS, ...options };
  }

  /** The user chose `value`. `final` (finger lifted) sends it without waiting. */
  set = (value: T, final = false): void => {
    this.show(value);
    clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(() => this.release(), this.options.hold);

    clearTimeout(this.sendTimer);
    this.sendTimer = undefined;
    const due = this.options.leading ? this.lastSentAt + this.options.wait - Date.now() : this.options.wait;
    if (final || due <= 0) this.sendNow();
    else this.sendTimer = setTimeout(() => this.sendNow(), due);
  };

  /** The hub reports `actual`. Once that is what the user asked for, the draft is done. */
  confirm(actual: T | null): void {
    this.actual = actual;
    const settled = this.sendTimer === undefined && this.lastSent !== null;
    if (this.value !== null && settled && Object.is(this.value, actual)) this.release();
  }

  /** The control is going away: send what is still waiting, then stop. */
  dispose(): void {
    if (this.sendTimer !== undefined) this.sendNow();
    clearTimeout(this.holdTimer);
    this.disposed = true;
  }

  private sendNow(): void {
    clearTimeout(this.sendTimer);
    this.sendTimer = undefined;
    const value = this.value;
    if (value === null || Object.is(value, this.lastSent)) return;
    // Back where the hub already is, with nothing sent on the way: no command.
    if (this.lastSent === null && Object.is(value, this.actual)) {
      this.release();
      return;
    }
    this.lastSent = value;
    this.lastSentAt = Date.now();
    void this.send(value).then((ok) => {
      const movedOn = !Object.is(this.value, value) || this.sendTimer !== undefined;
      if (movedOn) return;
      // Failed: stop showing a value the hub does not have. Or the hub was
      // there already, so no new state will come to confirm it.
      if (!ok || Object.is(value, this.actual)) this.release();
    });
  }

  /** Back to showing the hub's value. A later change, even to the same value, is sent again. */
  private release(): void {
    clearTimeout(this.sendTimer);
    clearTimeout(this.holdTimer);
    this.sendTimer = undefined;
    this.lastSent = null;
    this.show(null);
  }

  private show(value: T | null): void {
    if (Object.is(this.value, value)) return;
    this.value = value;
    if (!this.disposed) this.onChange(value);
  }
}
