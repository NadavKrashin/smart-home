"""How fast something is used, and what that means for the days ahead.

Rates are exact fractions, in units per day, so rounding up to whole packs is
never off by one because of a float.
"""

from __future__ import annotations

import statistics
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from fractions import Fraction

from .ledger import Incoming, Lot, Purchase, Shelf
from .model import HOME_TIME, Settings

DAY = timedelta(days=1)


@dataclass(frozen=True)
class Usage:
    per_day: Fraction
    # Too few whole weeks for a median yet.
    small_sample: bool


@dataclass(frozen=True)
class Outlook:
    """One walk through the days ahead."""

    # Demand that nothing covers. A shortage is over when it is over: later stock does not repay it.
    unmet: Fraction
    runs_out: datetime | None


def days(span: timedelta) -> Fraction:
    return Fraction(span // timedelta(microseconds=1), DAY // timedelta(microseconds=1))


def later(start: datetime, count: Fraction) -> datetime:
    return start + timedelta(microseconds=int(count * (DAY // timedelta(microseconds=1))))


def measured_usage(shelf: Shelf, settings: Settings) -> Usage | None:
    """What the scale saw being used: the median week, or the average of a shorter warm-up."""
    # Only steps that show use, and nothing else, count; the time they cover counts with them.
    # A day without use is covered time with a drop of zero, so it lowers the rate as it should.
    steps = [
        step
        for step in shelf.steps
        if step.kind == "use"
        and step.end > step.start
        and step.end - step.start <= settings.reading_gap
        and not any(step.start - settings.match_window < at <= step.end + settings.match_window for at in shelf.returns)
    ]
    if not steps:
        return None

    last = steps[-1].end
    weeks = []
    for number in range(settings.weeks_max):
        end = last - number * 7 * DAY
        used, covered = _used_between(steps, end - 7 * DAY, end)
        if covered >= settings.week_covered_days:
            weeks.append(used / covered)
    if len(weeks) >= settings.weeks_min:
        return Usage(max(Fraction(0), statistics.median(weeks)), small_sample=False)

    used, covered = _used_between(steps, steps[0].start, last)
    if covered < settings.warm_up_days:
        return None
    return Usage(max(Fraction(0), used / covered), small_sample=True)


def _used_between(steps: Iterable, start: datetime, end: datetime) -> tuple[Fraction, Fraction]:
    """Amount used and days covered. A step across the edge counts for the part inside."""
    used = covered = Fraction(0)
    for step in steps:
        inside = min(step.end, end) - max(step.start, start)
        if inside > timedelta(0):
            covered += days(inside)
            used += (step.before - step.after) * days(inside) / days(step.end - step.start)
    return used, covered


def look_ahead(
    lots: Iterable[Lot],
    incoming: Iterable[Incoming],
    keeps_days: int | None,
    per_day: Fraction,
    now: datetime,
    start: datetime,
    end: datetime,
) -> Outlook:
    """Walk from `now` to `end` and add up what is missing from `start` on.

    What expires first is used first, and what has expired is gone.
    """
    stock = [[Fraction(lot.amount), lot.expires] for lot in lots]
    arrivals = sorted(incoming, key=lambda item: item.at)
    turns = {now, start, end}
    turns.update(lot[1] for lot in stock if lot[1] is not None)
    turns.update(item.at for item in arrivals)
    if keeps_days is not None:
        turns.update(item.at + keeps_days * DAY for item in arrivals)
    moments = sorted(moment for moment in turns if now <= moment <= end)

    unmet = Fraction(0)
    runs_out: datetime | None = None
    for moment, following in zip(moments, moments[1:]):
        while arrivals and arrivals[0].at <= moment:
            item = arrivals.pop(0)
            stock.append([Fraction(item.amount), None if keeps_days is None else item.at + keeps_days * DAY])
        stock = [lot for lot in stock if lot[1] is None or lot[1] > moment]
        stock.sort(key=lambda lot: (lot[1] is None, lot[1] or moment))

        wanted = per_day * days(following - moment)
        available = sum((lot[0] for lot in stock), Fraction(0))
        for lot in stock:
            used = min(wanted, lot[0])
            lot[0] -= used
            wanted -= used
        if wanted > 0:
            if runs_out is None:
                runs_out = later(moment, available / per_day)
            if moment >= start:
                unmet += wanted
    return Outlook(unmet, runs_out)


# --- Only receipts ------------------------------------------------------------


@dataclass(frozen=True)
class Habit:
    """How long the last purchase usually lasts, and how much is usually bought."""

    lasts: timedelta
    amount: int


def buying_habit(purchases: Sequence[Purchase], settings: Settings) -> Habit | None:
    """Purchases say when something is usually bought again, never how much is left."""
    trips: dict[object, list] = {}
    for purchase in purchases:
        # Two lines on one day are one trip.
        trip = trips.setdefault(purchase.at.astimezone(HOME_TIME).date(), [0, purchase.at])
        trip[0] += purchase.amount
    recent = [(amount, at) for amount, at in trips.values()][-settings.purchases_max :]
    gaps = [after[1] - before[1] for before, after in zip(recent, recent[1:])]
    if len(gaps) < settings.gaps_min:
        return None
    amounts = [amount for amount, _ in recent]
    if len(set(amounts)) == 1:
        lasts = statistics.median(gaps)
    else:
        # Different sizes: what was bought, except the last time, over the time it lasted.
        per_day = Fraction(sum(amounts[:-1])) / days(recent[-1][1] - recent[0][1])
        lasts = later(recent[-1][1], amounts[-1] / per_day) - recent[-1][1]
    return Habit(lasts, statistics.median_low(amounts))
