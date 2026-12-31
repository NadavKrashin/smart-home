"""One delivery counts once, whatever arrives when, twice or not at all."""

from __future__ import annotations

import itertools
import random
import unittest
from dataclasses import replace
from datetime import timedelta

from supplies.ledger import take_stock
from supplies.model import Credit, Invoice, Line, Return, Settings

from .house import (
    CATALOG,
    COFFEE,
    DETERGENT,
    EGGS,
    MILK,
    STORE,
    ask,
    day,
    delivery,
    invoice,
    order,
    reading,
    spare,
)

NOW = day(3, 21)


def shelf(product, events, now=NOW):
    return take_stock(events, CATALOG, now, Settings()).shelves[product.id]


def elsewhere(product, events, now=NOW):
    return sum(lot.amount for lot in shelf(product, events, now).elsewhere)


class OneDelivery(unittest.TestCase):
    """Three milks ordered, two billed, two put next to the one in the fridge."""

    ordered = order("1", day(2), day(3, 18), milk=3)
    billed = invoice("A", day(3, 17), "1", milk=2)
    arrived = delivery("1", day(3, 18))
    one, three = reading(MILK, day(3, 8), 1), reading(MILK, day(3, 18, 20), 3)

    def test_ordered_is_not_at_home(self) -> None:
        milk = shelf(MILK, [self.ordered, self.one], day(3, 12))
        self.assertEqual((milk.tray.amount, [i.amount for i in milk.incoming]), (1, [3]))

    def test_the_bill_replaces_the_order(self) -> None:
        milk = shelf(MILK, [self.ordered, self.billed, self.one], day(3, 17, 30))
        self.assertEqual([i.amount for i in milk.incoming], [2])

    def test_every_order_of_events_gives_the_same_house(self) -> None:
        late_bill = replace(self.billed, seen=day(3, 20))
        credit = Credit(STORE, "C1", day(3, 20), day(3, 20))
        events = [self.ordered, late_bill, self.arrived, self.one, self.three, credit]
        homes = [
            take_stock([*shuffled, *shuffled], CATALOG, NOW, Settings()) for shuffled in itertools.permutations(events)
        ]
        self.assertTrue(all(home == homes[0] for home in homes))
        milk = homes[0].shelves["milk"]
        self.assertEqual((milk.tray.amount, milk.elsewhere, milk.incoming), (3, [], []))
        self.assertEqual(homes[0].problems, [])

    def test_put_away_before_it_is_marked_delivered(self) -> None:
        early = reading(MILK, day(3, 17, 30), 3)
        self.assertEqual(elsewhere(MILK, [self.ordered, self.billed, self.arrived, self.one, early]), 0)

    def test_the_shelf_confirms_a_delivery_nobody_marked(self) -> None:
        home = take_stock([self.ordered, self.billed, self.one, self.three], CATALOG, NOW, Settings())
        milk = home.shelves["milk"]
        self.assertEqual((milk.tray.amount, milk.elsewhere, milk.incoming, home.problems), (3, [], [], []))

    def test_two_orders_at_one_time_are_not_guessed_apart(self) -> None:
        other = order("2", day(2), day(3, 18), milk=2)
        home = take_stock([self.ordered, other, self.one, self.three], CATALOG, day(3, 19), Settings())
        self.assertEqual([i.amount for i in home.shelves["milk"].incoming], [3, 2])

    def test_an_order_that_never_came_stops_counting(self) -> None:
        home = take_stock([self.ordered], CATALOG, day(3, 20, 1), Settings())
        self.assertEqual(home.shelves["milk"].incoming, [])
        self.assertIn("Order 1 has not been confirmed", home.problems[0])

    def test_cancelled(self) -> None:
        gone = order("1", day(2, 12), day(3, 18), revision=2, cancelled=True, milk=3)
        home = take_stock([gone, self.ordered], CATALOG, day(3), Settings())
        self.assertEqual((home.shelves["milk"].incoming, home.problems), ([], []))


class Documents(unittest.TestCase):
    def amounts(self, *events):
        home = take_stock(events, CATALOG, NOW, Settings())
        return [p.amount for p in home.shelves["eggs"].purchases], home.problems

    def test_the_same_receipt_three_times(self) -> None:
        first = invoice("0042", day(1), eggs=1)
        copies = [replace(first, seen=day(1, hour)) for hour in (1, 5)]
        self.assertEqual(self.amounts(first, *copies), ([12], []))

    def test_a_copy_that_disagrees_is_held(self) -> None:
        first = invoice("0042", day(1), eggs=1)
        misread = invoice("0042", day(1), seen=day(2), eggs=7)
        amounts, problems = self.amounts(misread, first)
        self.assertEqual(amounts, [12])
        self.assertIn("disagree", problems[0])

    def test_a_correction_replaces(self) -> None:
        first = invoice("0042", day(1), eggs=1)
        self.assertEqual(self.amounts(replace(first, lines=(Line("eggs", packs=2),), revision=2), first), ([24], []))

    def test_unknown_items_are_reported_and_bags_are_not(self) -> None:
        amounts, problems = self.amounts(invoice("1", day(1), eggs=1, bag=1, mystery=1))
        self.assertEqual(amounts, [12])
        self.assertEqual(problems, ["Unknown item mystery from demo. It is not counted."])

    def test_item_codes_keep_their_zeros(self) -> None:
        bill = Invoice(STORE, "1", day(1), day(1), (Line("007", packs=2),))
        self.assertEqual(self.amounts(bill)[0], [12])
        bill = Invoice(STORE, "1", day(1), day(1), (Line("7", packs=2),))
        self.assertEqual(self.amounts(bill)[0], [])

    def test_smaller_substitute_reopens_only_the_rest(self) -> None:
        events = [order("1", day(2), day(4), coffee=1), invoice("A", day(3), "1", coffee_small=1)]
        self.assertEqual([i.amount for i in shelf(COFFEE, events).incoming], [250])

    def test_delivered_without_any_document(self) -> None:
        home = take_stock([delivery("9", day(1))], CATALOG, NOW, Settings())
        self.assertIn("Order 9 was delivered", home.problems[0])


class Elsewhere(unittest.TestCase):
    full = [reading(DETERGENT, day(0), 900), spare(DETERGENT, day(0), True)]

    def test_a_spare_moved_to_the_tray_is_the_same_bottle(self) -> None:
        # The slot reports after the scale does, or before it: no bottle appears or disappears.
        for minutes in (-10, 10):
            with self.subTest(minutes):
                moved = [
                    reading(DETERGENT, day(1), 20),
                    reading(DETERGENT, day(2), 1500),
                    spare(DETERGENT, day(2) + timedelta(minutes=minutes), False),
                ]
                bottle = shelf(DETERGENT, [*self.full, *moved])
                self.assertEqual((bottle.tray.amount, bottle.spare, bottle.elsewhere), (1500, False, []))

    def test_taken_from_the_slot_and_not_on_the_tray(self) -> None:
        self.assertEqual(elsewhere(DETERGENT, [*self.full, spare(DETERGENT, day(1), False)]), 1500)

    def test_second_bag_waits_in_a_cupboard(self) -> None:
        events = [reading(COFFEE, day(0), 40), invoice("1", day(1), coffee=2), reading(COFFEE, day(1, 1), 500)]
        self.assertEqual(elsewhere(COFFEE, events), 500)
        # Weeks later it goes on the tray.
        events += [reading(COFFEE, day(24), 10), reading(COFFEE, day(24, 1), 500)]
        self.assertEqual(elsewhere(COFFEE, events, day(25)), 0)

    def test_a_return_leaves_once(self) -> None:
        events = [reading(COFFEE, day(0), 40), invoice("1", day(1), coffee=1)]
        self.assertEqual(elsewhere(COFFEE, [*events, Return("coffee", 500, day(2), day(2))]), 0)

    def test_what_does_not_keep_expires(self) -> None:
        events = [reading(MILK, day(0), 1), invoice("1", day(1), milk=2)]
        self.assertEqual(elsewhere(MILK, events, day(7)), 2)
        self.assertEqual(elsewhere(MILK, events, day(8)), 0)


class Replayed(unittest.TestCase):
    def test_a_busy_month_shuffled_and_doubled(self) -> None:
        events = [reading(COFFEE, day(n, 20), 500 - 20 * (n % 24)) for n in range(28)]
        events += [spare(DETERGENT, day(0), True), spare(DETERGENT, day(9), False)]
        for week in range(4):
            arrival = day(7 * week + 2, 18)
            events += [
                order(f"o{week}", arrival - timedelta(days=1), arrival, eggs=1, detergent=week % 2, coffee=1),
                invoice(f"i{week}", arrival, f"o{week}", eggs=1, coffee=1),
                delivery(f"o{week}", arrival),
            ]
        now = day(27, 20)
        expected = ask(events, now, day(30))
        shuffler = random.Random(7)
        for _ in range(50):
            mixed = events + shuffler.sample(events, 20)
            shuffler.shuffle(mixed)
            self.assertEqual(ask(mixed, now, day(30)), expected)

    def test_nothing_from_the_future_is_used(self) -> None:
        events = [invoice("1", day(1), seen=day(5), eggs=1), reading(COFFEE, day(6), 10)]
        home = take_stock(events, CATALOG, day(4), Settings())
        self.assertEqual((home.shelves[EGGS.id].purchases, home.shelves["coffee"].tray), ([], None))


if __name__ == "__main__":
    unittest.main()
