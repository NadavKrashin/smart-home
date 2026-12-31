"""Go through past orders one by one and ask what the list would have said.

For each order only what had been seen a moment before it was placed counts,
so the past is judged without knowing the future. Three lists are compared:

- "same again": everything that was in the order before;
- "receipts": the engine, with only orders and receipts;
- "shelves": the engine, with the scales, slots and answers as well.

What was really ordered stands in for what was needed. That is a fair guess
and not the truth: an order can hold something nobody needed.
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from .decide import Decision, Plan, Window, plan
from .load import BadFile, load
from .model import HOME_TIME, Answer, Catalog, Event, Order, Reading, Settings, Spare

LISTS = ("same again", "receipts", "shelves")
OUTCOMES = ("right", "extra", "missed", "asked", "unsure")


@dataclass
class Turn:
    order: Order
    bought: frozenset[str]
    plan: Plan
    # Per list: product -> buy, ask (one of the few questions), check (unsure, not asked) or skip.
    said: dict[str, dict[str, str]]


def replay(
    events: Sequence[Event], catalog: Catalog, gap_days: int | None = None, settings: Settings | None = None
) -> list[Turn]:
    first: dict[tuple[str, str], Order] = {}
    for event in sorted((e for e in events if isinstance(e, Order)), key=lambda o: (o.seen, o.revision)):
        first.setdefault((event.store, event.id), event)
    receipts = [event for event in events if not isinstance(event, (Reading, Spare, Answer))]

    turns: list[Turn] = []
    for order in first.values():
        # What was known just before it was placed. The order after this one is
        # not known then either, so its date is assumed, never read from the file.
        now = order.seen - timedelta(seconds=1)
        following = order.arrival + timedelta(days=gap_days) if gap_days else None
        window = Window(order.arrival, following)
        with_shelves = plan(events, catalog, window, now, settings)
        only_receipts = plan(receipts, catalog, window, now, settings)
        bought = frozenset(
            sku.product
            for line in order.lines
            if (sku := catalog.skus.get((order.store, line.sku))) and sku.product is not None
        )
        said = {
            "receipts": _actions(only_receipts),
            "shelves": _actions(with_shelves),
        }
        if turns:
            before = turns[-1].bought
            said["same again"] = {p.id: "buy" if p.id in before else "skip" for p in catalog.products}
        turns.append(Turn(order, bought, with_shelves, said))
    return turns


def _actions(result: Plan) -> dict[str, str]:
    # A top-up is a purchase too, only sooner.
    return {d.product.id: "buy" if d.packs or d.top_up else "ask" if d.ask else d.action for d in result.decisions}


def score(turns: Sequence[Turn]) -> dict[str, Counter]:
    """Per list: right (bought), extra (said buy, was not bought), missed (said skip, was bought), asked, unsure.

    "unsure" is a shortcoming, not a neutral outcome: the list knew too little and did not even ask.

    The first order has no order before it, so it is left out for every list.
    """
    result: dict[str, Counter] = {name: Counter() for name in LISTS}
    for turn in turns[1:]:
        for name in LISTS:
            for product, action in turn.said[name].items():
                bought = product in turn.bought
                if action in ("ask", "check"):
                    outcome = "asked" if action == "ask" else "unsure"
                elif action == "buy":
                    outcome = "right" if bought else "extra"
                elif bought:
                    outcome = "missed"
                else:
                    outcome = "left out"
                result[name][outcome] += 1
    return result


# --- Printing -----------------------------------------------------------------


def _local(moment: datetime) -> str:
    return f"{moment.astimezone(HOME_TIME):%a %d %b %H:%M}"


def describe(result: Plan) -> list[str]:
    """The list as text: buy first, then the questions, then what is covered."""
    lines = []
    for decision in result.decisions:
        if decision.top_up:
            lines.append(f"  TOP UP {_packs(decision, decision.top_up)} before the delivery")
    for action in ("buy", "check", "skip"):
        for decision in (d for d in result.decisions if d.action == action):
            if action == "buy":
                head = f"BUY    {_packs(decision, decision.packs)}"
            elif action == "check":
                head = f"{'ASK   ' if decision.ask else 'UNSURE'} {decision.product.name}"
            else:
                head = f"SKIP   {decision.product.name}"
            lines.append(f"  {head}: {decision.reason}")
    return lines + [f"  ! {problem}" for problem in result.problems]


def _packs(decision: Decision, count: int) -> str:
    return f"{count} x {decision.product.name}"


def main(arguments: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python3 -m supplies", description="Replay past orders from a household file."
    )
    parser.add_argument("file", help="household file (JSON), see supplies/README.md")
    parser.add_argument(
        "--gap", type=int, metavar="DAYS", help="days between deliveries (default: 14, or 7 for fresh food)"
    )
    options = parser.parse_args(arguments)
    if options.gap is not None and options.gap < 1:
        parser.error("--gap must be at least 1")
    try:
        catalog, events = load(options.file)
    except (BadFile, OSError) as error:
        print(f"Cannot read the household file. {error}", file=sys.stderr)
        return 1

    turns = replay(events, catalog, options.gap)
    if not turns:
        print("There are no orders in this file, so there is nothing to replay.")
        return 0
    for turn in turns:
        print(f"Order {turn.order.id}, placed {_local(turn.order.seen)}, for {_local(turn.order.arrival)}")
        print("\n".join(describe(turn.plan)))
        names = [product.name for product in catalog.products if product.id in turn.bought]
        print(f"  Ordered: {', '.join(names) or 'nothing from the list'}\n")

    print("All orders but the first. What was ordered stands in for what was needed.")
    print(f"{'':12}" + "".join(f"{outcome:>8}" for outcome in OUTCOMES))
    for name, counts in score(turns).items():
        print(f"{name:12}" + "".join(f"{counts[outcome]:>8}" for outcome in OUTCOMES))
    return 0
