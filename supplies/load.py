"""Read a household file: products, item codes and events, as JSON.

README.md shows the format. The file is checked while it is read, and a
mistake names the place: a wrong unit or a number typed as text must stop
here, not turn into a wrong list.
"""

from __future__ import annotations

import json
import pathlib
from collections.abc import Iterable
from datetime import datetime, timezone
from typing import Any

from .model import (
    HOME_TIME,
    LEVELS,
    UNITS,
    Answer,
    Catalog,
    Credit,
    Delivery,
    Event,
    Invoice,
    Line,
    Order,
    Product,
    Reading,
    Return,
    Sku,
    Spare,
)


class BadFile(ValueError):
    """The household file is wrong; the message says where."""


SECTIONS = {
    "products",
    "skus",
    "orders",
    "invoices",
    "deliveries",
    "credits",
    "returns",
    "readings",
    "spares",
    "answers",
}


def load(path: str | pathlib.Path) -> tuple[Catalog, list[Event]]:
    try:
        data = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise BadFile(f"{path} is not valid JSON: {error}") from error
    return parse(data)


def parse(data: dict[str, Any]) -> tuple[Catalog, list[Event]]:
    if not isinstance(data, dict):
        raise BadFile("The file must hold one JSON object.")
    unknown = set(data) - SECTIONS
    if unknown:
        raise BadFile(f"Unknown sections: {', '.join(sorted(unknown))}.")
    catalog = _catalog(data)
    return catalog, _events(data, {product.id: product for product in catalog.products}, catalog)


def _catalog(data: dict[str, Any]) -> Catalog:
    products: dict[str, Product] = {}
    for entry in _Entry.each(data, "products"):
        product = Product(
            id=entry.text("id"),
            name=entry.text("name"),
            unit=entry.one_of("unit", UNITS),
            pack=entry.count("pack", at_least=1),
            tray=entry.flag("tray"),
            spare=entry.flag("spare"),
            keeps_days=entry.count("keeps_days", at_least=1) if entry.has("keeps_days") else None,
        )
        entry.done()
        if product.id in products:
            raise BadFile(f"{entry.where}: product {product.id} is listed twice.")
        products[product.id] = product

    skus: dict[tuple[str, str], Sku] = {}
    for entry in _Entry.each(data, "skus"):
        key = (entry.text("store"), entry.text("sku"))
        if entry.flag("ignore"):
            sku = Sku(None)
        else:
            product = _known(entry, products)
            sku = Sku(product.id, entry.count("pack", at_least=1) if entry.has("pack") else product.pack)
        entry.done()
        if key in skus:
            raise BadFile(f"{entry.where}: item {key[1]} of {key[0]} is listed twice.")
        skus[key] = sku
    return Catalog(tuple(products.values()), skus)


def _events(data: dict[str, Any], products: dict[str, Product], catalog: Catalog) -> list[Event]:
    events: list[Event] = []
    for entry in _Entry.each(data, "orders"):
        store = entry.text("store")
        events.append(
            Order(
                store,
                entry.text("id"),
                *entry.when(),
                arrival=entry.time("arrival"),
                lines=_lines(entry, store, products, catalog),
                revision=entry.count("revision", at_least=1) if entry.has("revision") else 1,
                cancelled=entry.flag("cancelled"),
            )
        )
        entry.done()
    for entry in _Entry.each(data, "invoices"):
        store = entry.text("store")
        events.append(
            Invoice(
                store,
                entry.text("number"),
                *entry.when(),
                lines=_lines(entry, store, products, catalog),
                order=entry.text("order") if entry.has("order") else None,
                revision=entry.count("revision", at_least=1) if entry.has("revision") else 1,
            )
        )
        entry.done()
    for entry in _Entry.each(data, "deliveries"):
        events.append(Delivery(entry.text("store"), entry.text("order"), *entry.when()))
        entry.done()
    for entry in _Entry.each(data, "credits"):
        events.append(Credit(entry.text("store"), entry.text("number"), *entry.when()))
        entry.done()
    for entry in _Entry.each(data, "returns"):
        events.append(Return(_known(entry, products).id, entry.count("amount", at_least=1), *entry.when()))
        entry.done()
    for entry in _Entry.each(data, "readings"):
        product = _known(entry, products)
        if not product.tray:
            raise BadFile(f'{entry.where}: {product.id} has a reading but is not on a tray ("tray": true).')
        events.append(Reading(product.id, entry.count("amount") if entry.has("amount") else None, *entry.when()))
        entry.done()
    for entry in _Entry.each(data, "spares"):
        product = _known(entry, products)
        if not product.spare:
            raise BadFile(f'{entry.where}: {product.id} has no slot for a spare ("spare": true).')
        events.append(Spare(product.id, entry.flag("present") if entry.has("present") else None, *entry.when()))
        entry.done()
    for entry in _Entry.each(data, "answers"):
        level = entry.one_of("level", LEVELS)
        events.append(Answer(_known(entry, products).id, level, entry.time("window"), *entry.when()))
        entry.done()
    return events


def _lines(entry: _Entry, store: str, products: dict[str, Product], catalog: Catalog) -> tuple[Line, ...]:
    lines = []
    for line in entry.children("lines"):
        sku = line.text("sku")
        if line.has("amount"):
            # A weighed item. Its unit is written out, so that grams never pass for millilitres.
            unit = line.one_of("unit", UNITS)
            known = catalog.skus.get((store, sku))
            if known and known.product and products[known.product].unit != unit:
                raise BadFile(
                    f"{line.where}: {known.product} is counted in {products[known.product].unit}, not {unit}."
                )
            lines.append(Line(sku, amount=line.count("amount")))
        else:
            lines.append(Line(sku, packs=line.count("packs")))
        line.done()
    return tuple(lines)


def _known(entry: _Entry, products: dict[str, Product]) -> Product:
    name = entry.text("product")
    if name not in products:
        raise BadFile(f"{entry.where}: there is no product {name}.")
    return products[name]


class _Entry:
    """One object of the file. It knows where it is, and which of its fields have been read."""

    def __init__(self, value: Any, where: str) -> None:
        if not isinstance(value, dict):
            raise BadFile(f"{where} must be an object.")
        self.value, self.where = value, where
        self.read: set[str] = set()

    @classmethod
    def each(cls, data: dict[str, Any], section: str, where: str = "") -> Iterable[_Entry]:
        items = data.get(section, [])
        if not isinstance(items, list):
            raise BadFile(f"{where}{section} must be a list.")
        return [cls(item, f"{where}{section}[{index}]") for index, item in enumerate(items)]

    def children(self, name: str) -> Iterable[_Entry]:
        self.read.add(name)
        return self.each(self.value, name, f"{self.where}.")

    def has(self, name: str) -> bool:
        self.read.add(name)
        return self.value.get(name) is not None

    def _get(self, name: str, kind: type, what: str) -> Any:
        self.read.add(name)
        value = self.value.get(name)
        # In Python, True is also an int.
        if not isinstance(value, kind) or (kind is int and isinstance(value, bool)):
            raise BadFile(f"{self.where}: {name} must be {what}, not {json.dumps(value, ensure_ascii=False)}.")
        return value

    def text(self, name: str) -> str:
        # Also for item codes and numbers of documents: they can start with a zero.
        value = self._get(name, str, "text in quotes")
        if not value.strip():
            raise BadFile(f"{self.where}: {name} is empty.")
        return value

    def count(self, name: str, at_least: int = 0) -> int:
        value = self._get(name, int, "a whole number")
        if value < at_least:
            raise BadFile(f"{self.where}: {name} must be at least {at_least}.")
        return value

    def flag(self, name: str) -> bool:
        return self._get(name, bool, "true or false") if self.has(name) else False

    def one_of(self, name: str, allowed: tuple[str, ...]) -> str:
        value = self.text(name)
        if value not in allowed:
            raise BadFile(f"{self.where}: {name} must be one of {', '.join(allowed)}, not {value}.")
        return value

    def time(self, name: str) -> datetime:
        """A moment. Without an offset it is the time at home."""
        text = self.text(name)
        try:
            # Python before 3.11 does not know the final Z.
            moment = datetime.fromisoformat(text[:-1] + "+00:00" if text.endswith("Z") else text)
        except ValueError:
            raise BadFile(f"{self.where}: {name} must be a time like 2026-10-04T18:30, not {text}.") from None
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=HOME_TIME)
        return moment.astimezone(timezone.utc)

    def when(self) -> tuple[datetime, datetime]:
        """`at`, and `seen` when the system learned of it later."""
        at = self.time("at")
        seen: datetime | None = self.time("seen") if self.has("seen") else None
        if seen is not None and seen < at:
            raise BadFile(f"{self.where}: it cannot be seen before it happened.")
        return at, seen or at

    def done(self) -> None:
        unknown = set(self.value) - self.read
        if unknown:
            raise BadFile(f"{self.where}: unknown fields: {', '.join(sorted(unknown))}.")
