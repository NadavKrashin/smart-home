"""Buy, check or skip: the rules of the list, one product at a time."""

from __future__ import annotations

import unittest
from datetime import timedelta

from supplies.decide import Slot, Window, next_window, plan
from supplies.forecast import measured_usage
from supplies.ledger import take_stock
from supplies.model import Return, Settings

from .house import (
    CATALOG,
    COFFEE,
    DETERGENT,
    EGGS,
    MILK,
    SOAP,
    about,
    answer,
    ask,
    day,
    delivery,
    invoice,
    order,
    reading,
    scale,
    spare,
)

NOW = day(28, 18)
TOMORROW = NOW + timedelta(days=1)
IN_A_WEEK = TOMORROW + timedelta(days=7)
IN_A_FORTNIGHT = TOMORROW + timedelta(days=14)


class WorkedExample(unittest.TestCase):
    """230 g of coffee, 20 g a day, the delivery is tomorrow, two days of buffer."""

    coffee = scale(COFFEE, NOW, left=230, per_day=20)

    def test_weekly_deliveries_skip(self) -> None:
        self.assertEqual(about(COFFEE, ask(self.coffee, NOW, TOMORROW, IN_A_WEEK)).action, "skip")

    def test_fortnightly_deliveries_buy_one(self) -> None:
        decision = about(COFFEE, ask(self.coffee, NOW, TOMORROW, IN_A_FORTNIGHT))
        self.assertEqual((decision.action, decision.packs, decision.top_up), ("buy", 1, 0))
        self.assertEqual(decision.reason, "230 g left, about 11 days.")

    def test_a_bag_that_nobody_has_seen_since_is_a_question(self) -> None:
        delivered = [order("1", day(20), day(21, 18), coffee=1), delivery("1", day(21, 18))]
        decision = about(COFFEE, ask(self.coffee + delivered, NOW, TOMORROW, IN_A_FORTNIGHT))
        self.assertEqual((decision.action, decision.ask), ("check", True))
        self.assertIn("Another 500 g was delivered", decision.reason)

    def test_the_answer_settles_it(self) -> None:
        delivered = [order("1", day(20), day(21, 18), coffee=1), delivery("1", day(21, 18))]
        for level, action in (("plenty", "skip"), ("out", "buy")):
            with self.subTest(level):
                events = [*self.coffee, *delivered, answer(COFFEE, NOW, level, TOMORROW)]
                self.assertEqual(about(COFFEE, ask(events, NOW, TOMORROW, IN_A_FORTNIGHT)).action, action)

    def test_exactly_enough_is_enough(self) -> None:
        # 20 g for tomorrow, then 16 days: 340 g in all, and not a gram more is needed.
        for left, packs in ((340, 0), (339, 1)):
            with self.subTest(left):
                decision = about(COFFEE, ask(scale(COFFEE, NOW, left, 20), NOW, TOMORROW, IN_A_FORTNIGHT))
                self.assertEqual(decision.packs, packs)

    def test_following_delivery_not_known_assumes_a_fortnight(self) -> None:
        self.assertEqual(about(COFFEE, ask(self.coffee, NOW, TOMORROW)).action, "buy")


class Gaps(unittest.TestCase):
    def test_running_out_before_the_delivery_is_a_separate_top_up(self) -> None:
        arrival = NOW + timedelta(days=5)
        milk = scale(MILK, NOW, left=2, per_day=1)
        decision = about(MILK, ask(milk, NOW, arrival, arrival + timedelta(days=7)))
        # Three days are missing before it. After it: seven days, because milk keeps no longer.
        self.assertEqual((decision.action, decision.top_up, decision.packs), ("buy", 3, 7))
        self.assertEqual(decision.runs_out, NOW + timedelta(days=2))

    def test_fresh_food_is_bought_for_as_long_as_it_keeps(self) -> None:
        decision = about(MILK, ask(scale(MILK, NOW, left=1, per_day=1), NOW, TOMORROW, IN_A_FORTNIGHT))
        self.assertEqual(decision.packs, 7)
        self.assertIn("It keeps 7 days, so it will not last", decision.reason)

    def test_a_past_shortage_is_not_bought_again_later(self) -> None:
        # Long empty by the time it arrives: the order covers 9 days, not 9 plus the days without.
        arrival = NOW + timedelta(days=40)
        coffee = scale(COFFEE, NOW, left=0, per_day=100)
        decision = about(COFFEE, ask(coffee, NOW, arrival, arrival + timedelta(days=7)))
        self.assertEqual(decision.packs, 2)

    def test_what_expires_does_not_count(self) -> None:
        # Six cartons, one a day, but they came five days ago and keep seven.
        milk = [
            reading(MILK, NOW - timedelta(days=d), n) for d, n in ((9, 4), (8, 3), (7, 2), (6, 1), (5, 11), (4, 10))
        ]
        milk += [reading(MILK, NOW - timedelta(days=d), n) for d, n in ((3, 9), (2, 8), (1, 7), (0, 6))]
        decision = about(MILK, ask(milk, NOW, TOMORROW, TOMORROW + timedelta(days=3)))
        # Day 1 and 2 come from stock. Then five days (three plus the buffer) minus the one still covered.
        self.assertEqual(decision.packs, 4)

    def test_what_is_on_its_way_counts_once(self) -> None:
        coffee = scale(COFFEE, NOW, left=230, per_day=20)
        coffee.append(order("1", NOW - timedelta(hours=1), TOMORROW, coffee=1))
        self.assertEqual(about(COFFEE, ask(coffee, NOW, TOMORROW, IN_A_FORTNIGHT)).action, "skip")

    def test_a_later_delivery_does_not_fix_an_earlier_gap(self) -> None:
        coffee = scale(COFFEE, NOW, left=60, per_day=20)
        coffee.append(order("later", NOW, TOMORROW + timedelta(days=5), coffee=4))
        decision = about(COFFEE, ask(coffee, NOW, TOMORROW, IN_A_FORTNIGHT))
        # 40 g on arrival lasts two days; three days are bare before the big order.
        self.assertEqual((decision.action, decision.packs), ("buy", 1))


class Doubt(unittest.TestCase):
    coffee = scale(COFFEE, NOW, left=30, per_day=20)

    def test_silent_scale_never_decides(self) -> None:
        later = NOW + timedelta(minutes=16)
        decision = about(COFFEE, ask(self.coffee, later, TOMORROW, IN_A_FORTNIGHT))
        self.assertEqual(decision.action, "check")
        self.assertIn("The scale is not answering", decision.reason)

    def test_missing_from_the_tray_is_not_empty(self) -> None:
        events = [*self.coffee, reading(COFFEE, NOW + timedelta(minutes=1), None)]
        decision = about(COFFEE, ask(events, NOW + timedelta(minutes=2), TOMORROW, IN_A_FORTNIGHT))
        self.assertEqual(decision.action, "check")
        self.assertIn("Missing from its tray", decision.reason)

    def test_low_stands_in_for_a_silent_scale(self) -> None:
        later = NOW + timedelta(hours=1)
        events = [*self.coffee, answer(COFFEE, later, "low", TOMORROW)]
        self.assertEqual(about(COFFEE, ask(events, later, TOMORROW, IN_A_FORTNIGHT)).action, "buy")

    def test_slow_upward_drift_lowers_certainty(self) -> None:
        # The scale creeps up by 10 g a night; what it says now may be 200 g too much.
        events = scale(COFFEE, NOW - timedelta(days=20), left=230, per_day=20)
        events += [reading(COFFEE, NOW - timedelta(days=20 - n), 230 + 10 * n) for n in range(1, 21)]
        decision = about(COFFEE, ask(events, NOW, TOMORROW, IN_A_FORTNIGHT))
        self.assertEqual(decision.action, "check")
        self.assertIn("drifting", decision.reason)

    def test_new_scale_says_so(self) -> None:
        decision = about(COFFEE, ask(scale(COFFEE, NOW, 230, 20, history=1), NOW, TOMORROW, IN_A_FORTNIGHT))
        self.assertEqual(decision.action, "check")
        decision = about(COFFEE, ask(scale(COFFEE, NOW, 230, 20, history=5), NOW, TOMORROW, IN_A_FORTNIGHT))
        self.assertEqual(decision.action, "buy")
        self.assertIn("only a few days of readings", decision.reason)

    def test_no_more_than_three_questions_most_urgent_first(self) -> None:
        result = ask(self.coffee, NOW + timedelta(hours=1), TOMORROW, IN_A_FORTNIGHT)
        self.assertEqual(sum(d.action == "check" for d in result.decisions), 6)
        self.assertEqual(sum(d.ask for d in result.decisions), 3)
        self.assertTrue(about(COFFEE, result).ask)


class SpareSlot(unittest.TestCase):
    full = [spare(SOAP, day(1), True)]

    def decide(self, *events: object, now=NOW):
        return about(SOAP, ask([*self.full, *events], now, now + timedelta(days=1), now + timedelta(days=8)))

    def test_in_its_slot(self) -> None:
        self.assertEqual(self.decide().action, "skip")

    def test_empty_asks_for_exactly_one(self) -> None:
        decision = self.decide(spare(SOAP, day(20), False))
        self.assertEqual((decision.action, decision.packs), ("buy", 1))

    def test_lifted_for_a_moment(self) -> None:
        self.assertEqual(self.decide(spare(SOAP, NOW - timedelta(seconds=30), False)).action, "skip")
        self.assertEqual(self.decide(spare(SOAP, NOW - timedelta(seconds=60), False)).action, "buy")

    def test_ordered_once(self) -> None:
        empty = spare(SOAP, day(20), False)
        self.assertEqual(self.decide(empty, order("1", day(28), day(29, 18), soap=1)).action, "skip")

    def test_switch_that_does_not_answer(self) -> None:
        self.assertEqual(self.decide(spare(SOAP, day(20), None)).action, "check")

    def test_refill_delivered_but_slot_stays_empty(self) -> None:
        events = [spare(SOAP, day(20), False), order("1", day(27), day(28, 12), soap=1), delivery("1", day(28, 12))]
        self.assertEqual(self.decide(*events).reason, "A new spare was delivered. Put it in its slot.")
        self.assertEqual(self.decide(*events, now=day(32)).action, "check")

    def test_spare_next_to_a_tray_counts_as_stock(self) -> None:
        bottle = scale(DETERGENT, NOW, left=200, per_day=40)
        for present, action in ((True, "skip"), (False, "buy"), (None, "check")):
            with self.subTest(present):
                events = [*bottle, spare(DETERGENT, NOW, present)]
                if present is False:
                    events = [*bottle, spare(DETERGENT, day(1), False)]
                self.assertEqual(about(DETERGENT, ask(events, NOW, TOMORROW, IN_A_FORTNIGHT)).action, action)


class OnlyReceipts(unittest.TestCase):
    # Twelve eggs every seven days.
    weekly = [invoice(str(n), day(7 * n, 12), eggs=1) for n in range(4)]

    def test_due_is_a_question_never_a_purchase(self) -> None:
        now = day(26)
        decision = about(EGGS, ask(self.weekly, now, day(27), day(34)))
        self.assertEqual((decision.action, decision.packs), ("check", 0))
        self.assertIn("usually due around 1 Nov", decision.reason)

    def test_not_due_yet(self) -> None:
        self.assertEqual(about(EGGS, ask(self.weekly, day(22), day(23), day(26))).action, "skip")

    def test_two_gaps_are_not_a_habit(self) -> None:
        self.assertIn("Not bought often enough", about(EGGS, ask(self.weekly[:3], day(22), day(23))).reason)

    def test_different_sizes_go_by_amount(self) -> None:
        # 12, 24, 12 lasted 28 days: 12 last 7 days, so the 24 bought last keep for 14.
        eggs = [
            invoice(str(n), day(at, 12), eggs=count) for n, (at, count) in enumerate(((0, 1), (7, 2), (21, 1), (28, 2)))
        ]
        self.assertIn("due around 15 Nov", about(EGGS, ask(eggs, day(29), day(30), day(55))).reason)

    def test_answers(self) -> None:
        now, arrival = day(26), day(27)
        buy = about(EGGS, ask([*self.weekly, answer(EGGS, now, "low", arrival)], now, arrival))
        self.assertEqual((buy.action, buy.packs), ("buy", 1))
        plenty = [*self.weekly, answer(EGGS, now, "plenty", arrival)]
        self.assertEqual(about(EGGS, ask(plenty, now, arrival)).action, "skip")
        # "Plenty" was said for that delivery. For a later one it is asked again.
        self.assertEqual(about(EGGS, ask(plenty, now, day(30))).action, "check")

    def test_low_is_ordered_once(self) -> None:
        now, arrival = day(26), day(27)
        events = [*self.weekly, answer(EGGS, now, "low", arrival), order("9", now, arrival, eggs=1)]
        self.assertEqual(about(EGGS, ask(events, now, arrival)).action, "skip")

    def test_an_answer_ends_when_more_arrives(self) -> None:
        events = [*self.weekly, answer(EGGS, day(26), "out", day(27)), invoice("9", day(27), eggs=1)]
        self.assertNotEqual(about(EGGS, ask(events, day(28), day(29), day(30))).evidence, "answer")


class UsageRate(unittest.TestCase):
    def rate(self, events, now=NOW):
        return measured_usage(take_stock(events, CATALOG, now, Settings()).shelves["coffee"], Settings())

    def test_one_wild_week_does_not_move_the_median(self) -> None:
        # Guests in the last week: 100 g a day instead of 20.
        events = [reading(COFFEE, day(n), 2000 - 20 * n) for n in range(22)]
        events += [reading(COFFEE, day(21 + n), 1580 - 100 * n) for n in range(1, 8)]
        self.assertEqual(self.rate(events, day(28)).per_day, 20)

    def test_days_without_use_count(self) -> None:
        events = [reading(COFFEE, day(n), 1000 - 40 * (n // 2)) for n in range(29)]
        self.assertEqual(self.rate(events, day(28)).per_day, 20)

    def test_lifted_and_put_back_unchanged_is_no_use(self) -> None:
        events = []
        for n in range(6):
            events += [
                reading(COFFEE, day(n, 8), 800),
                reading(COFFEE, day(n, 9), None),
                reading(COFFEE, day(n, 10), 800),
            ]
        self.assertEqual(self.rate(events, day(6)).per_day, 0)

    def test_a_refill_and_a_silent_week_are_not_use(self) -> None:
        events = [reading(COFFEE, day(n), 300 - 20 * n) for n in range(6)]
        events += [reading(COFFEE, day(6), 500)]
        events += [reading(COFFEE, day(6 + n), 500 - 20 * n) for n in range(1, 4)]
        events += [reading(COFFEE, day(20), 40)]
        self.assertEqual(self.rate(events, day(20)).per_day, 20)

    def test_a_returned_bag_is_not_use(self) -> None:
        events = [reading(COFFEE, day(n), 1000 - 20 * n) for n in range(5)]
        events += [Return("coffee", 500, day(4, 12), day(4, 12))]
        events += [reading(COFFEE, day(5 + n), 400 - 20 * n) for n in range(5)]
        self.assertEqual(self.rate(events, day(9)).per_day, 20)


class Windows(unittest.TestCase):
    slots = [Slot(day(1, 18), day(0, 20)), Slot(day(8, 18), day(7, 20)), Slot(day(15, 18), day(14, 20))]

    def test_first_slot_that_can_still_change(self) -> None:
        self.assertEqual(next_window(self.slots, day(0, 19)), Window(day(1, 18), day(8, 18)))
        # Past its cutoff, the first one is on its way and the next one is planned.
        self.assertEqual(next_window(self.slots, day(0, 21)), Window(day(8, 18), day(15, 18)))
        self.assertEqual(next_window(self.slots, day(8)), Window(day(15, 18), None))
        self.assertIsNone(next_window(self.slots, day(15)))

    def test_nonsense_is_refused(self) -> None:
        with self.assertRaises(ValueError):
            plan([], CATALOG, Window(day(1)), day(2))
        with self.assertRaises(ValueError):
            plan([], CATALOG, Window(day(3), day(3)), day(2))


if __name__ == "__main__":
    unittest.main()
