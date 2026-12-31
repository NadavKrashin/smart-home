"""Products, events and the tunable numbers.

Quantities are whole numbers in the product's own unit. Units are never
converted: a 1.5 litre bottle that stands on a scale is a product in grams,
and its `pack` is what a full one weighs without the bottle.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Union
from zoneinfo import ZoneInfo

HOME_TIME = ZoneInfo("Asia/Jerusalem")

UNITS = ("g", "ml", "unit")
LEVELS = ("plenty", "low", "out")


@dataclass(frozen=True)
class Settings:
    """Every number the decisions depend on. `chosen:` marks the ones the design does not give."""

    # Days of supply to keep in hand when the following delivery arrives.
    buffer_days: int = 2
    # Days between deliveries while the following one is not known.
    assumed_gap_durable: int = 14
    assumed_gap_perishable: int = 7
    # Questions per order. The rest is listed as unsure, without asking.
    max_questions: int = 3

    # Putting the shopping away and the delivery's recorded time can differ this much.
    match_window: timedelta = timedelta(hours=2)
    # A scale that has been silent longer than this is not believed.
    stale_after: timedelta = timedelta(minutes=15)
    # A spare lifted for less than this has not left its slot.
    spare_settles: timedelta = timedelta(seconds=60)
    # chosen: a refill was delivered but its slot stays empty. After this, ask.
    spare_conflict: timedelta = timedelta(days=3)

    # Usage is the median of this many whole weeks.
    weeks_min: int = 3
    weeks_max: int = 6
    # chosen: a week counts as whole with this many days of readings.
    week_covered_days: int = 6
    # chosen: with fewer days of readings than this there is no estimate at all.
    warm_up_days: int = 3
    # chosen: nothing is concluded from two readings further apart than this.
    reading_gap: timedelta = timedelta(days=2)
    # A scale moves this much by itself (grams).
    noise_g: int = 5

    # Purchase intervals say "usually due" after this many gaps...
    gaps_min: int = 3
    # ...looking back over this many purchases.
    purchases_max: int = 12


@dataclass(frozen=True)
class Product:
    id: str
    name: str
    unit: str
    # What one pack to buy holds.
    pack: int
    # It stands on a scale (or is counted), so readings say how much is left.
    tray: bool = False
    # An unopened spare has its own slot with a switch.
    spare: bool = False
    # Days it stays good after it arrives. None: longer than any gap between orders.
    keeps_days: int | None = None


@dataclass(frozen=True)
class Sku:
    """What a shop's item code means here. `product` None: known, and not a supply (a bag, a deposit)."""

    product: str | None
    pack: int = 0


@dataclass(frozen=True)
class Catalog:
    products: tuple[Product, ...]
    skus: dict[tuple[str, str], Sku] = field(default_factory=dict)


@dataclass(frozen=True)
class Line:
    """One line of an order or invoice: a number of packs, or the final weight of a weighed item."""

    sku: str
    packs: int | None = None
    amount: int | None = None


# --- Events -------------------------------------------------------------------
#
# `at` is when it happened, `seen` when the system learned of it. The state of
# the house follows `at`; a replay may only use what had been `seen`.


@dataclass(frozen=True)
class Order:
    """An order was placed or changed. The highest revision counts."""

    store: str
    id: str
    at: datetime
    seen: datetime
    arrival: datetime
    lines: tuple[Line, ...]
    revision: int = 1
    cancelled: bool = False


@dataclass(frozen=True)
class Invoice:
    """The final bill. With an order it replaces what was ordered; without one it is a shop receipt."""

    store: str
    number: str
    at: datetime
    seen: datetime
    lines: tuple[Line, ...]
    order: str | None = None
    revision: int = 1


@dataclass(frozen=True)
class Delivery:
    store: str
    order: str
    at: datetime
    seen: datetime


@dataclass(frozen=True)
class Credit:
    """Money back. It moves no goods, so it changes nothing here; see `Return`."""

    store: str
    number: str
    at: datetime
    seen: datetime


@dataclass(frozen=True)
class Return:
    """Goods that left the house again."""

    product: str
    amount: int
    at: datetime
    seen: datetime


@dataclass(frozen=True)
class Reading:
    """What the tray holds, without packaging. None: lifted off, or the reading cannot be trusted."""

    product: str
    amount: int | None
    at: datetime
    seen: datetime


@dataclass(frozen=True)
class Spare:
    """The spare's slot is taken, empty, or (None) not answering."""

    product: str
    present: bool | None
    at: datetime
    seen: datetime


@dataclass(frozen=True)
class Answer:
    """One tap on a question. "plenty" holds for the delivery it was asked for, the others until more arrives."""

    product: str
    level: str
    window: datetime
    at: datetime
    seen: datetime


Event = Union[Order, Invoice, Delivery, Credit, Return, Reading, Spare, Answer]
