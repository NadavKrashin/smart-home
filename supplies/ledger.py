"""From events to what is at home and what is on its way.

Everything is worked out again from all events, sorted by when they happened.
Nothing is ever added to a running total, so an event that arrives late, twice
or in another order cannot count twice.

One source sets each quantity. For a product on a tray that is the scale: a
delivery never adds to it. What was delivered but has not appeared on the tray
or in the spare's slot is kept apart as `elsewhere`: probably in a cupboard,
not certain.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, TypeVar

from .model import (
    Answer,
    Catalog,
    Delivery,
    Event,
    Invoice,
    Line,
    Order,
    Product,
    Reading,
    Return,
    Settings,
    Spare,
)

T = TypeVar("T")


@dataclass(frozen=True)
class Lot:
    """An amount that arrived together. `expires` None: it keeps."""

    amount: int
    expires: datetime | None = None


@dataclass(frozen=True)
class Incoming:
    amount: int
    at: datetime


@dataclass(frozen=True)
class Purchase:
    amount: int
    at: datetime


@dataclass(frozen=True)
class Step:
    """Two readings in a row, and what the change between them means."""

    start: datetime
    end: datetime
    before: int
    after: int
    # "use", "supply" (a pack was added) or "drift" (it rose, by too little to be a pack).
    kind: str


@dataclass
class Shelf:
    """All that is known about one product at one moment."""

    product: Product
    # The last believable reading, and why it cannot be used now (None: it can).
    tray: Lot | None = None
    tray_at: datetime | None = None
    tray_problem: str | None = None
    # How much of the reading is a slow rise that nothing explains.
    drift: int = 0
    steps: list[Step] = field(default_factory=list)
    returns: list[datetime] = field(default_factory=list)
    # The slot: True, False, or None when it does not answer.
    spare: bool | None = None
    spare_since: datetime | None = None
    # Delivered, not seen on the tray or in the slot.
    elsewhere: list[Lot] = field(default_factory=list)
    incoming: list[Incoming] = field(default_factory=list)
    purchases: list[Purchase] = field(default_factory=list)
    answer: Answer | None = None


@dataclass
class Home:
    shelves: dict[str, Shelf]
    # What a person should look at: unknown items, conflicting documents, orders that never arrived.
    problems: list[str]


@dataclass
class Shipment:
    """One order with its bills, or one shop receipt."""

    name: str
    arrival: datetime | None
    delivered: datetime | None
    amounts: dict[str, int]


def take_stock(events: Iterable[Event], catalog: Catalog, now: datetime, settings: Settings) -> Home:
    """The house at `now`, from everything that had been seen by then."""
    known: dict[type, list[Any]] = defaultdict(list)
    for event in set(events):
        if event.seen <= now and event.at <= now:
            known[type(event)].append(event)
    for group in known.values():
        group.sort(key=lambda event: (event.at, repr(event)))

    problems: list[str] = []
    shelves = {product.id: Shelf(product) for product in catalog.products}
    for shelf in shelves.values():
        mine = shelf.product.id
        _read_tray(shelf, [e for e in known[Reading] if e.product == mine], now, settings)
        shelf.returns = [e.at for e in known[Return] if e.product == mine]

    shipments = _shipments(known, catalog, problems)
    _infer_deliveries(shipments, shelves, settings)
    for shipment in shipments:
        _receive(shipment, shelves, now, settings, problems)

    for shelf in shelves.values():
        mine = shelf.product.id
        shelf.purchases.sort(key=lambda purchase: purchase.at)
        slots = _settled([e for e in known[Spare] if e.product == mine], now, settings)
        if slots:
            shelf.spare, shelf.spare_since = slots[-1].present, slots[-1].at
        answers = [e for e in known[Answer] if e.product == mine]
        shelf.answer = _standing_answer(shelf, answers)
        returns = [e for e in known[Return] if e.product == mine]
        shelf.elsewhere = _elsewhere(shelf, slots, answers, returns, now, settings)
    return Home(shelves, sorted(problems))


# --- Orders and bills ---------------------------------------------------------


def _shipments(known: dict[type, list[Any]], catalog: Catalog, problems: list[str]) -> list[Shipment]:
    orders = _latest(known[Order], lambda o: (o.store, o.id), "order", problems)
    invoices = _latest(known[Invoice], lambda i: (i.store, i.number), "invoice", problems)
    delivered: dict[tuple[str, str], datetime] = {}
    for delivery in known[Delivery]:
        delivered.setdefault((delivery.store, delivery.order), delivery.at)

    bills: dict[tuple[str, str], list[Invoice]] = defaultdict(list)
    shipments = []
    for (store, number), invoice in invoices.items():
        if invoice.order is not None:
            bills[store, invoice.order].append(invoice)
        else:
            amounts = _amounts(store, invoice.lines, catalog, problems)
            shipments.append(Shipment(f"receipt {number}", invoice.at, invoice.at, amounts))

    for key in sorted({*orders, *bills, *delivered}):
        store, order_id = key
        order = orders.get(key)
        if order and order.cancelled and key not in delivered:
            continue
        # The bill replaces what was ordered. A missing item is then simply not on its way.
        if key in bills:
            lines = [line for bill in bills[key] for line in bill.lines]
        else:
            lines = list(order.lines) if order else []
        if key in delivered and not lines:
            problems.append(f"Order {order_id} was delivered, but there is no order or invoice to say what was in it.")
        shipments.append(
            Shipment(
                f"order {order_id}",
                order.arrival if order else None,
                delivered.get(key),
                _amounts(store, lines, catalog, problems),
            )
        )
    return shipments


def _latest(documents: Sequence[T], key: Any, what: str, problems: list[str]) -> dict[Any, T]:
    """One document per identity: the highest revision. The same document in email, PDF and photo is one."""
    chosen: dict[Any, Any] = {}
    # First seen first, so that a contradicting copy never replaces the original.
    for document in sorted(documents, key=lambda d: (d.seen, repr(d))):  # type: ignore[attr-defined]
        current = chosen.get(key(document))
        if current is None or document.revision > current.revision:
            chosen[key(document)] = document
        elif document.revision == current.revision and _content(document) != _content(current):
            problems.append(f"Two versions of {what} {key(document)[1]} disagree. The first one is used.")
    return chosen


def _content(document: Any) -> Any:
    lines = sorted(document.lines, key=repr)
    return lines, getattr(document, "arrival", None), getattr(document, "cancelled", None)


def _amounts(store: str, lines: Iterable[Line], catalog: Catalog, problems: list[str]) -> dict[str, int]:
    amounts: dict[str, int] = defaultdict(int)
    for line in lines:
        sku = catalog.skus.get((store, line.sku))
        if sku is None:
            problems.append(f"Unknown item {line.sku} from {store}. It is not counted.")
        elif sku.product is not None:
            amounts[sku.product] += line.amount if line.amount is not None else (line.packs or 0) * sku.pack
    return dict(amounts)


def _infer_deliveries(shipments: list[Shipment], shelves: dict[str, Shelf], settings: Settings) -> None:
    """A pack that appears on a tray around the promised time means the order arrived.

    Only when a single open order explains it: two orders due at the same time
    are never told apart by guessing.
    """
    waiting = [s for s in shipments if s.delivered is None and s.arrival is not None]
    found: dict[int, datetime] = {}
    for shelf in shelves.values():
        for step in shelf.steps:
            if step.kind != "supply":
                continue
            matches = [
                s
                for s in waiting
                if s.amounts.get(shelf.product.id) and abs(step.end - s.arrival) <= settings.match_window
            ]
            if len(matches) == 1:
                index = id(matches[0])
                found[index] = min(found.get(index, step.end), step.end)
    for shipment in waiting:
        shipment.delivered = found.get(id(shipment))


def _receive(
    shipment: Shipment, shelves: dict[str, Shelf], now: datetime, settings: Settings, problems: list[str]
) -> None:
    late = shipment.arrival is None or now > shipment.arrival + settings.match_window
    if shipment.delivered is None and late:
        # It must not go on hiding a shortage.
        problems.append(f"{shipment.name.capitalize()} has not been confirmed as delivered. It is not counted.")
        return
    for product, amount in shipment.amounts.items():
        shelf = shelves.get(product)
        if shelf is None or amount <= 0:
            continue
        if shipment.delivered is not None:
            shelf.purchases.append(Purchase(amount, shipment.delivered))
        elif shipment.arrival is not None:
            shelf.incoming.append(Incoming(amount, max(shipment.arrival, now)))


# --- The tray and the slot ----------------------------------------------------


def _read_tray(shelf: Shelf, readings: list[Reading], now: datetime, settings: Settings) -> None:
    product = shelf.product
    noise = settings.noise_g if product.unit == "g" else 0
    good = [(r.at, r.amount) for r in readings if r.amount is not None]
    for (start, before), (end, after) in zip(good, good[1:]):
        rise = after - before
        if rise * 2 >= product.pack:
            kind = "supply"
        elif rise > noise:
            kind = "drift"
        else:
            kind = "use"
        shelf.steps.append(Step(start, end, before, after, kind))

    if not good:
        shelf.tray_problem = "no reading yet"
        return
    shelf.tray_at, amount = good[-1]
    filled = None
    for step in shelf.steps:
        if step.kind == "supply":
            filled, shelf.drift = step.end, 0
        elif step.kind == "drift":
            shelf.drift += step.after - step.before
    shelf.drift = min(shelf.drift, amount)
    # All of it is dated by the last pack added: older remains are used first.
    shelf.tray = Lot(amount, _expiry(product, filled))
    if readings[-1].amount is None:
        shelf.tray_problem = "missing from its tray"
    elif now - shelf.tray_at > settings.stale_after:
        shelf.tray_problem = "the scale is not answering"


def _settled(slots: list[Spare], now: datetime, settings: Settings) -> list[Spare]:
    """The slot's changes, without a spare that was only lifted for a moment."""
    result: list[Spare] = []
    for index, slot in enumerate(slots):
        until = slots[index + 1].at if index + 1 < len(slots) else now
        if slot.present is False and until - slot.at < settings.spare_settles:
            continue
        if not result or result[-1].present != slot.present:
            result.append(slot)
    return result


def _standing_answer(shelf: Shelf, answers: list[Answer]) -> Answer | None:
    """The last answer, unless more has arrived since."""
    if not answers:
        return None
    last = answers[-1]
    arrivals = [p.at for p in shelf.purchases] + [s.end for s in shelf.steps if s.kind == "supply"]
    return None if any(at > last.at for at in arrivals) else last


def _expiry(product: Product, arrived: datetime | None) -> datetime | None:
    if product.keeps_days is None or arrived is None:
        return None
    return arrived + timedelta(days=product.keeps_days)


# --- Elsewhere ----------------------------------------------------------------


def _elsewhere(
    shelf: Shelf,
    slots: list[Spare],
    answers: list[Answer],
    returns: list[Return],
    now: datetime,
    settings: Settings,
) -> list[Lot]:
    """Follow packs that were delivered, or taken from the slot, until they show up on the tray or in the slot.

    A pack can show up shortly before the event that explains it: the shopping
    is put away and only then marked as delivered. Such a pack is remembered
    for `match_window`, and the explanation then adds nothing.
    """
    product = shelf.product
    if not (product.tray or product.spare):
        return []
    # (when, order at the same moment, amount): arrivals first, then what takes from them.
    moves: list[tuple[datetime, int, int]] = [(p.at, 0, p.amount) for p in shelf.purchases]
    for step in shelf.steps:
        if step.kind == "supply":
            # In whole packs: the old pack's remains were thrown out in the same moment.
            packs = max(1, round((step.after - step.before) / product.pack))
            moves.append((step.end, 1, -packs * product.pack))
    taken: bool | None = None
    for slot in slots:
        if slot.present is None:
            continue
        # Without a tray, a pack that leaves the slot has been opened: it is no longer a spare.
        if taken and not slot.present and product.tray:
            moves.append((slot.at, 0, product.pack))
        elif taken is False and slot.present:
            moves.append((slot.at, 1, -product.pack))
        taken = slot.present
    moves += [(r.at, 1, -r.amount) for r in returns]
    # "low" and "out" mean there is no other pack in a cupboard.
    moves += [(a.at, 2, 0) for a in answers if a.level != "plenty"]

    lots: list[Lot] = []
    early: list[tuple[datetime, int]] = []
    for at, rank, amount in sorted(moves):
        if rank == 2:
            lots = []
        elif amount > 0:
            early = [(when, left) for when, left in early if at - when <= settings.match_window]
            while amount and early:
                when, left = early.pop(0)
                used = min(amount, left)
                amount -= used
                if left > used:
                    early.insert(0, (when, left - used))
            if amount:
                lots.append(Lot(amount, _expiry(product, at)))
        else:
            missing = -amount
            while missing and lots:
                lot = lots.pop(0)
                used = min(missing, lot.amount)
                missing -= used
                if lot.amount > used:
                    lots.insert(0, Lot(lot.amount - used, lot.expires))
            if missing:
                early.append((at, missing))
    return [lot for lot in lots if lot.expires is None or lot.expires > now]
