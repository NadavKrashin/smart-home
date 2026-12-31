"""A made-up house for the tests: a few products, and short ways to write events.

Time is counted in days from `START`, a Sunday at midnight at home, so
`day(3, 18)` is Wednesday at 18:00.
"""

from __future__ import annotations

from datetime import datetime, timedelta

from supplies.decide import Decision, Plan, Window, plan
from supplies.model import (
    HOME_TIME,
    Answer,
    Catalog,
    Delivery,
    Event,
    Invoice,
    Line,
    Order,
    Product,
    Reading,
    Sku,
    Spare,
)

STORE = "demo"
START = datetime(2026, 10, 4, tzinfo=HOME_TIME)

COFFEE = Product("coffee", "Coffee", "g", 500, tray=True)
DETERGENT = Product("detergent", "Detergent", "g", 1500, tray=True, spare=True)
MILK = Product("milk", "Milk", "unit", 1, tray=True, keeps_days=7)
SOAP = Product("soap", "Hand soap", "unit", 1, spare=True)
EGGS = Product("eggs", "Eggs", "unit", 12)
TOMATOES = Product("tomatoes", "Tomatoes", "g", 1000, keeps_days=7)

CATALOG = Catalog(
    (COFFEE, DETERGENT, MILK, SOAP, EGGS, TOMATOES),
    {
        **{(STORE, p.id): Sku(p.id, p.pack) for p in (COFFEE, DETERGENT, MILK, SOAP, EGGS, TOMATOES)},
        (STORE, "coffee-small"): Sku("coffee", 250),
        (STORE, "007"): Sku("eggs", 6),
        (STORE, "bag"): Sku(None),
    },
)


def day(number: float, hour: int = 0, minute: int = 0) -> datetime:
    return START + timedelta(days=number, hours=hour, minutes=minute)


def lines(**packs: int) -> tuple[Line, ...]:
    return tuple(Line(sku.replace("_", "-"), packs=count) for sku, count in packs.items())


def order(
    name: str, at: datetime, arrival: datetime, revision: int = 1, cancelled: bool = False, **packs: int
) -> Order:
    return Order(STORE, name, at, at, arrival, lines(**packs), revision, cancelled)


def invoice(number: str, at: datetime, order: str | None = None, seen: datetime | None = None, **packs: int) -> Invoice:
    return Invoice(STORE, number, at, seen or at, lines(**packs), order)


def delivery(name: str, at: datetime) -> Delivery:
    return Delivery(STORE, name, at, at)


def reading(product: Product, at: datetime, amount: int | None) -> Reading:
    return Reading(product.id, amount, at, at)


def spare(product: Product, at: datetime, present: bool | None) -> Spare:
    return Spare(product.id, present, at, at)


def answer(product: Product, at: datetime, level: str, window: datetime) -> Answer:
    return Answer(product.id, level, window, at, at)


def scale(product: Product, now: datetime, left: int, per_day: int, history: int = 28) -> list[Event]:
    """Daily readings that end at `now` with `left`, going down by `per_day`."""
    return [reading(product, now - timedelta(days=back), left + per_day * back) for back in range(history, -1, -1)]


def ask(events: list[Event], now: datetime, arrival: datetime, following: datetime | None = None) -> Plan:
    return plan(events, CATALOG, Window(arrival, following), now)


def about(product: Product, result: Plan) -> Decision:
    return next(decision for decision in result.decisions if decision.product == product)
