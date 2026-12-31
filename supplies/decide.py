"""Buy, check or skip: the list for one delivery.

The question for each product: if it is skipped now, will it run out before
the delivery after this one? The answer is worked out twice, for the least and
the most that may be at home:

- even the most is not enough: buy what is missing then, the smallest amount
  that is certainly needed;
- even the least is enough: skip;
- otherwise the unknown part decides, so ask.

A product known only from receipts is never bought on its own: receipts say
when it is usually bought again, not what is left.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone

from .forecast import DAY, Usage, buying_habit, look_ahead, measured_usage
from .ledger import Home, Lot, Shelf, take_stock
from .model import HOME_TIME, Catalog, Event, Product, Settings

FAR_AWAY = datetime.max.replace(tzinfo=timezone.utc)


@dataclass(frozen=True)
class Slot:
    """A delivery that can be booked: when it comes, and until when its order can be changed."""

    arrival: datetime
    cutoff: datetime


@dataclass(frozen=True)
class Window:
    """The delivery that can still be changed, and the first one after it (None: not known)."""

    arrival: datetime
    following: datetime | None = None


@dataclass(frozen=True)
class Decision:
    product: Product
    action: str
    reason: str
    # What the decision rests on: "scale", "spare", "receipts" or "answer".
    evidence: str
    packs: int = 0
    # Packs for before the delivery: it runs out sooner than that.
    top_up: int = 0
    # One of the few questions worth asking for this order.
    ask: bool = False
    runs_out: datetime | None = None


@dataclass(frozen=True)
class Plan:
    window: Window
    decisions: tuple[Decision, ...]
    problems: tuple[str, ...]


def next_window(slots: Iterable[Slot], now: datetime) -> Window | None:
    """The first delivery that can still be changed. One past its cutoff is on its way, not a chance to order."""
    coming = sorted((slot for slot in slots if slot.arrival > now), key=lambda slot: slot.arrival)
    for index, slot in enumerate(coming):
        if slot.cutoff > now:
            following = coming[index + 1].arrival if index + 1 < len(coming) else None
            return Window(slot.arrival, following)
    return None


def plan(
    events: Iterable[Event],
    catalog: Catalog,
    window: Window,
    now: datetime,
    settings: Settings | None = None,
) -> Plan:
    settings = settings or Settings()
    if window.arrival <= now:
        raise ValueError("The delivery to plan for must be in the future.")
    if window.following is not None and window.following <= window.arrival:
        raise ValueError("The following delivery must come after the one to plan for.")
    home: Home = take_stock(events, catalog, now, settings)
    decisions = [_decide(shelf, window, now, settings) for shelf in home.shelves.values()]
    # Ask first about what may run out first.
    checks = [index for index, decision in enumerate(decisions) if decision.action == "check"]
    checks.sort(key=lambda index: decisions[index].runs_out or FAR_AWAY)
    for index in checks[: settings.max_questions]:
        decisions[index] = replace(decisions[index], ask=True)
    return Plan(window, tuple(decisions), tuple(home.problems))


def _decide(shelf: Shelf, window: Window, now: datetime, settings: Settings) -> Decision:
    answer = shelf.answer
    if answer and answer.level == "plenty" and answer.window == window.arrival:
        return Decision(shelf.product, "skip", "You said there is plenty.", "answer")
    # "low" and "out" stay true until more arrives, so they hold for a later delivery too.
    short = answer.level if answer and answer.level != "plenty" else None
    if shelf.product.tray:
        return _by_scale(shelf, short, window, now, settings)
    if shelf.product.spare:
        return _by_spare(shelf, short, now, settings)
    return _by_receipts(shelf, short, window, now, settings)


def _by_scale(shelf: Shelf, short: str | None, window: Window, now: datetime, settings: Settings) -> Decision:
    product = shelf.product
    usage = measured_usage(shelf, settings)
    if usage is None or shelf.tray is None:
        if short:
            return _said(shelf, short, 1, now)
        why = shelf.tray_problem or "not enough readings yet to know how fast it goes"
        return Decision(product, "check", f"{_sentence(why)}.", "scale")

    spare = [Lot(product.pack)] if shelf.spare is not False and product.spare else []
    most = [shelf.tray, *spare, *shelf.elsewhere]
    least = [Lot(shelf.tray.amount - shelf.drift, shelf.tray.expires), *(spare if shelf.spare else [])]
    if shelf.tray_problem:
        least = [Lot(0)]
        if short:
            most = least

    end = _following(product, window, settings) + settings.buffer_days * DAY
    if product.keeps_days is not None:
        # Buying more than lasts this long only makes waste.
        end = min(end, window.arrival + product.keeps_days * DAY)

    def packs(lots: list[Lot], start: datetime, until: datetime) -> int:
        ahead = look_ahead(lots, shelf.incoming, product.keeps_days, usage.per_day, now, start, until)
        return math.ceil(ahead.unmet / product.pack)

    # With the most that may be at home: certainly needed. With the least: perhaps needed.
    buy, perhaps_buy = packs(most, window.arrival, end), packs(least, window.arrival, end)
    top_up, perhaps_top_up = packs(most, now, window.arrival), packs(least, now, window.arrival)
    runs_out = look_ahead(least, shelf.incoming, product.keeps_days, usage.per_day, now, now, end).runs_out

    reason = _left(shelf, usage)
    if shelf.tray_problem:
        reason = f"{_sentence(shelf.tray_problem)}. Last seen: {reason}"
        if not short:
            return Decision(product, "check", reason, "scale", runs_out=runs_out)
        reason = f"You said it is {short}. {reason}"
    if buy:
        action = "buy"
        if _following(product, window, settings) > end:
            reason += f" It keeps {product.keeps_days} days, so it will not last until the delivery after."
    elif perhaps_buy or (perhaps_top_up and not top_up):
        action = "check"
        reason += f" {_unsure(shelf)}"
    else:
        action = "skip"
    return Decision(product, action, reason, "scale", buy, top_up, runs_out=runs_out)


def _by_spare(shelf: Shelf, short: str | None, now: datetime, settings: Settings) -> Decision:
    """The slot says whether there is a spare, and nothing about how full the open one is."""
    product = shelf.product
    if shelf.incoming:
        return Decision(product, "skip", "A new spare is on its way.", "spare")
    if short:
        return _said(shelf, short, 1, now)
    if shelf.spare is None:
        return Decision(product, "check", "The spare's slot is not answering.", "spare")
    if shelf.spare:
        return Decision(product, "skip", "The spare is in its slot.", "spare")
    if shelf.elsewhere:
        # Delivered, so do not buy another. If the slot stays empty the switch may be broken.
        since = max(shelf.purchases[-1].at if shelf.purchases else now, shelf.spare_since or now)
        if now - since < settings.spare_conflict:
            return Decision(product, "skip", "A new spare was delivered. Put it in its slot.", "spare")
        return Decision(product, "check", "A new spare was delivered, but its slot is still empty.", "spare")
    return Decision(product, "buy", "The last spare left its slot.", "spare", 1)


def _by_receipts(shelf: Shelf, short: str | None, window: Window, now: datetime, settings: Settings) -> Decision:
    product = shelf.product
    habit = buying_habit(shelf.purchases, settings)
    if short:
        return _said(shelf, short, math.ceil(habit.amount / product.pack) if habit else 1, now)
    if habit is None:
        if shelf.incoming:
            return Decision(product, "skip", "It is on its way.", "receipts")
        return Decision(product, "check", "Not bought often enough yet to know when it is due.", "receipts")

    last = max([p.at for p in shelf.purchases] + [item.at for item in shelf.incoming])
    due = last + habit.lasts
    if due >= _following(product, window, settings) + settings.buffer_days * DAY:
        return Decision(product, "skip", f"Usually due around {_day(due)}.", "receipts")
    return Decision(
        product, "check", f"Last bought {_day(last)}, usually due around {_day(due)}.", "receipts", runs_out=due
    )


def _said(shelf: Shelf, short: str, packs: int, now: datetime) -> Decision:
    if shelf.incoming:
        return Decision(shelf.product, "skip", f"You said it is {short}, and more is on its way.", "answer")
    runs_out = now if short == "out" else None
    return Decision(shelf.product, "buy", f"You said it is {short}.", "answer", packs, runs_out=runs_out)


def _following(product: Product, window: Window, settings: Settings) -> datetime:
    """The delivery after this one. Not known: assume a gap, the longer one for what keeps."""
    if window.following is not None:
        return window.following
    gap = settings.assumed_gap_durable if product.keeps_days is None else settings.assumed_gap_perishable
    # The same time of day at home, also across a clock change.
    return (window.arrival.astimezone(HOME_TIME) + timedelta(days=gap)).astimezone(timezone.utc)


# --- Words --------------------------------------------------------------------


def _left(shelf: Shelf, usage: Usage) -> str:
    assert shelf.tray is not None
    text = f"{amount(shelf.tray.amount, shelf.product)} left"
    if shelf.spare:
        text += " and a spare"
    if usage.per_day > 0:
        held = shelf.tray.amount + (shelf.product.pack if shelf.spare else 0)
        text += f", about {math.floor(held / usage.per_day)} days"
    return text + (" (from only a few days of readings)." if usage.small_sample else ".")


def _unsure(shelf: Shelf) -> str:
    if shelf.elsewhere:
        held = amount(sum(lot.amount for lot in shelf.elsewhere), shelf.product)
        return f"Another {held} was delivered and is not on the shelf."
    if shelf.product.spare and shelf.spare is None:
        return "The spare's slot is not answering."
    return "The scale has been drifting."


def amount(value: int, product: Product) -> str:
    return f"{value}" if product.unit == "unit" else f"{value} {product.unit}"


def _sentence(text: str) -> str:
    return text[:1].upper() + text[1:]


def _day(moment: datetime) -> str:
    local = moment.astimezone(HOME_TIME)
    return f"{local.day} {local:%b}"
