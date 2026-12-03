// The timing of a value the user is changing (draft.ts), with a fake clock.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DRAFT_DEFAULTS, Draft, type DraftOptions } from "./draft";

const SLIDER: Partial<DraftOptions> = { wait: 250, leading: true };
const STEPPER: Partial<DraftOptions> = { wait: 600, leading: false };

/** A draft wired to a fake hub that records what it is sent and answers when told to. */
function setup(options: Partial<DraftOptions>, actual: number | null = 50) {
  const sent: number[] = [];
  const answers: ((ok: boolean) => void)[] = [];
  const shown: (number | null)[] = [];
  const draft = new Draft<number>(
    (value) => {
      sent.push(value);
      return new Promise<boolean>((resolve) => answers.push(resolve));
    },
    (value) => shown.push(value),
    options,
  );
  draft.confirm(actual);
  /** The hub answers the oldest unanswered command. */
  const answer = async (ok: boolean) => {
    answers.shift()?.(ok);
    await Promise.resolve();
  };
  return { draft, sent, shown, answer };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a slider (leading)", () => {
  it("sends the first change at once and then at most one per wait", () => {
    const { draft, sent } = setup(SLIDER);
    draft.set(51);
    expect(sent).toEqual([51]);
    draft.set(52);
    draft.set(53);
    expect(sent).toEqual([51]);
    vi.advanceTimersByTime(250);
    expect(sent).toEqual([51, 53]);
  });

  it("sends the last value at once when the finger lifts", () => {
    const { draft, sent } = setup(SLIDER);
    draft.set(51);
    draft.set(60);
    draft.set(70, true);
    expect(sent).toEqual([51, 70]);
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([51, 70]);
  });

  it("does not send the same value twice", () => {
    const { draft, sent } = setup(SLIDER);
    draft.set(70);
    draft.set(70, true);
    expect(sent).toEqual([70]);
  });
});

describe("a stepper (trailing only)", () => {
  it("turns several taps into one command", () => {
    const { draft, sent } = setup(STEPPER, 24);
    draft.set(25);
    vi.advanceTimersByTime(300);
    draft.set(26);
    vi.advanceTimersByTime(300);
    draft.set(27);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(600);
    expect(sent).toEqual([27]);
  });

  it("sends nothing when the taps end where the hub already is", () => {
    const { draft, sent } = setup(STEPPER, 24);
    draft.set(25);
    draft.set(24);
    vi.advanceTimersByTime(600);
    expect(sent).toEqual([]);
    expect(draft.value).toBeNull();
  });
});

describe("what is shown", () => {
  it("is the user's value until the hub reports it", async () => {
    const { draft, shown, answer } = setup(SLIDER);
    draft.set(70, true);
    expect(draft.value).toBe(70);
    // The hub is still on its way there: keep the user's value.
    draft.confirm(60);
    expect(draft.value).toBe(70);
    await answer(true);
    expect(draft.value).toBe(70);
    draft.confirm(70);
    expect(draft.value).toBeNull();
    expect(shown).toEqual([70, null]);
  });

  it("is not given up while a newer value is still waiting to be sent", () => {
    const { draft } = setup(SLIDER);
    draft.set(60);
    draft.set(70);
    // The hub reports the first command; the user is already further.
    draft.confirm(60);
    expect(draft.value).toBe(70);
  });

  it("goes back to the hub's value when the command fails", async () => {
    const { draft, answer } = setup(SLIDER);
    draft.set(70, true);
    await answer(false);
    expect(draft.value).toBeNull();
  });

  it("keeps a newer value when an older command fails", async () => {
    const { draft, sent, answer } = setup(SLIDER);
    draft.set(60);
    draft.set(70);
    await answer(false);
    expect(draft.value).toBe(70);
    vi.advanceTimersByTime(250);
    expect(sent).toEqual([60, 70]);
  });

  it("goes back after the hold when the hub never confirms", async () => {
    const { draft, answer } = setup(SLIDER);
    draft.set(70, true);
    await answer(true);
    vi.advanceTimersByTime(DRAFT_DEFAULTS.hold - 1);
    expect(draft.value).toBe(70);
    vi.advanceTimersByTime(1);
    expect(draft.value).toBeNull();
  });

  it("sends the same value again after it was given up", async () => {
    const { draft, sent, answer } = setup(SLIDER);
    draft.set(70, true);
    await answer(false);
    vi.advanceTimersByTime(1000);
    draft.set(70, true);
    expect(sent).toEqual([70, 70]);
  });
});

describe("when the control goes away", () => {
  it("sends what was still waiting", () => {
    const { draft, sent } = setup(STEPPER, 24);
    draft.set(26);
    draft.dispose();
    expect(sent).toEqual([26]);
  });

  it("stops its timers and stays quiet", async () => {
    const { draft, sent, shown, answer } = setup(SLIDER);
    draft.set(70, true);
    draft.dispose();
    await answer(false);
    vi.advanceTimersByTime(DRAFT_DEFAULTS.hold);
    expect(sent).toEqual([70]);
    expect(shown).toEqual([70]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
