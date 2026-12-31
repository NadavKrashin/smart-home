"""The household file and the replay, on the example that comes with it."""

from __future__ import annotations

import contextlib
import io
import pathlib
import unittest
from datetime import timedelta

from supplies.load import BadFile, load, parse
from supplies.replay import main, replay, score

from .house import CATALOG, COFFEE, about, day, order, reading

EXAMPLE = pathlib.Path(__file__).resolve().parent.parent / "examples" / "household.json"

COFFEE_ENTRY = {"id": "coffee", "name": "Coffee", "unit": "g", "pack": 500, "tray": True}


class HouseholdFile(unittest.TestCase):
    def refuses(self, message: str, **data: object) -> None:
        with self.assertRaises(BadFile) as caught:
            parse({"products": [COFFEE_ENTRY], "skus": [{"store": "s", "sku": "01", "product": "coffee"}], **data})
        self.assertIn(message, str(caught.exception))

    def test_mistakes_name_the_place(self) -> None:
        at = {"at": "2026-10-04T18:00"}
        invoice = {"store": "s", "number": "1", **at}
        self.refuses("Unknown sections: orderz", orderz=[])
        self.refuses("readings[0]: there is no product tea", readings=[{"product": "tea", "amount": 1, **at}])
        self.refuses("amount must be a whole number", readings=[{"product": "coffee", "amount": "230", **at}])
        self.refuses("amount must be a whole number", readings=[{"product": "coffee", "amount": True, **at}])
        self.refuses("amount must be at least 0", readings=[{"product": "coffee", "amount": -5, **at}])
        self.refuses("unknown fields: amont", readings=[{"product": "coffee", "amont": 230, **at}])
        self.refuses("must be a time like", readings=[{"product": "coffee", "amount": 1, "at": "yesterday"}])
        self.refuses("before it happened", readings=[{"product": "coffee", "amount": 1, "seen": "2026-10-03", **at}])
        self.refuses("no slot for a spare", spares=[{"product": "coffee", "present": True, **at}])
        # An item code is text: as a number it would lose its zeros.
        self.refuses(
            "invoices[0].lines[0]: sku must be text", invoices=[{**invoice, "lines": [{"sku": 1, "packs": 1}]}]
        )

    def test_units_are_never_converted(self) -> None:
        invoice = {"store": "s", "number": "1", "at": "2026-10-04T18:00"}
        lines = [{"sku": "01", "amount": 500, "unit": "ml"}]
        self.refuses("coffee is counted in g, not ml", invoices=[{**invoice, "lines": lines}])

    def test_times_are_local_unless_they_say_otherwise(self) -> None:
        entry = {"product": "coffee", "amount": 1}
        moments = ("2026-10-04T18:00", "2026-10-04T18:00+03:00", "2026-10-04T15:00Z")
        _, events = parse({"products": [COFFEE_ENTRY], "readings": [{**entry, "at": moment} for moment in moments]})
        self.assertEqual({event.at for event in events}, {day(0, 18)})


class Replay(unittest.TestCase):
    def test_only_what_was_known_before_the_order_counts(self) -> None:
        events = [reading(COFFEE, day(n, 20), 300 - 20 * n) for n in range(8)]
        placed = order("1", day(7, 20, 5), day(8, 18), coffee=1)
        # The order itself, and all that came later, must not change what the list says.
        later = [reading(COFFEE, day(8, 20), 900), order("2", day(14), day(15), coffee=1)]
        turns = replay([*events, placed], CATALOG), replay([*events, placed, *later], CATALOG)
        self.assertEqual(turns[0][0].plan, turns[1][0].plan)
        self.assertEqual(about(COFFEE, turns[0][0].plan).action, "buy")

    def test_example(self) -> None:
        catalog, events = load(EXAMPLE)
        turns = replay(events, catalog, gap_days=7)
        result = score(turns)
        self.assertEqual(len(turns), 11)
        # With the shelves nothing is bought needlessly and nothing is wrongly skipped.
        shelves = result["shelves"]
        self.assertEqual((shelves["right"], shelves["extra"], shelves["missed"]), (6, 0, 0))
        self.assertGreater(result["same again"]["extra"], 0)
        self.assertGreater(result["same again"]["missed"], 0)
        # Receipts alone only ever ask.
        self.assertEqual(result["receipts"]["right"] + result["receipts"]["extra"], 0)
        for turn in turns:
            self.assertEqual(turn.plan.problems, ())
            self.assertLessEqual(sum(decision.ask for decision in turn.plan.decisions), 3)
            self.assertGreater(turn.order.arrival - turn.order.at, timedelta(0))

    def test_command(self) -> None:
        output, errors = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            self.assertEqual(main([str(EXAMPLE), "--gap", "7"]), 0)
            self.assertEqual(main(["no-such-file.json"]), 1)
        self.assertIn("BUY    1 x Coffee: 148 g left", output.getvalue())
        self.assertIn("Cannot read the household file", errors.getvalue())


if __name__ == "__main__":
    unittest.main()
