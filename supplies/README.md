# Household supplies

What to add to the next grocery order, and why. What it should do is in
[docs/plan.md](../docs/plan.md) (section 4, milestone 7). So far this is the
decision engine and a replay of past orders (step 1): Python 3.9 or later, no
dependencies, no network, nothing stored.

```sh
make supplies-test                 # the engine's tests
make supplies-replay GAP=7         # replay the made-up household, weekly deliveries
make supplies-replay FILE=supplies/private/home.json
```

The replay prints, for each past order, what the list would have said just
before it was placed, and then compares three lists: the previous order again,
receipts only, and receipts with the shelves. `right`, `extra` and `missed` are
measured against what was ordered; `asked` are the (at most three) questions;
`unsure` is what the list could not judge and did not ask about.

The made-up household buys exactly what it needs, so its result shows that the
rules work. It says nothing about how good the list is in a real home.

## Your own orders

Put your file in `supplies/private/`. Git ignores that folder: this repo is
public, and receipts say a lot about a home. A file is one JSON object with
these lists; all are optional except `products`.
[examples/household.json](examples/household.json) is a complete one.

| List | One entry |
| --- | --- |
| `products` | `id`, `name`, `unit` (`g`, `ml` or `unit`), `pack` (what one pack holds); optional `tray`, `spare`, `keeps_days` |
| `skus` | `store`, `sku`, `product`; optional `pack` for another size, or `ignore: true` for bags and deposits |
| `orders` | `store`, `id`, `at`, `arrival`, `lines`; optional `revision`, `cancelled` |
| `invoices` | `store`, `number`, `at`, `lines`; `order` if it belongs to one, otherwise it is a shop receipt |
| `deliveries` | `store`, `order`, `at` |
| `credits`, `returns` | money back (`store`, `number`, `at`); goods sent back (`product`, `amount`, `at`) |
| `readings` | `product`, `at`, `amount` without packaging; no `amount` means it is off its tray |
| `spares` | `product`, `at`, `present`; no `present` means the switch does not answer |
| `answers` | `product`, `at`, `level` (`plenty`, `low`, `out`), `window` (the delivery it was asked for) |

- A line is `{"sku": "0100...", "packs": 2}`, or for a weighed item
  `{"sku": "0407", "amount": 742, "unit": "g"}`.
- Item codes are text, because they can start with a zero.
- Units are never converted. Detergent on a scale is a product in grams, and its
  `pack` is what a full bottle weighs without the bottle.
- A time without an offset is Israel time. `seen` says when the system learned
  of something later than it happened, such as a bill that came a day late.

A mistake in the file stops the run and names the entry.

## Changing the rules

Every number (buffer, questions per order, how long a silent scale is believed)
is in `Settings` in `model.py`. `# chosen:` marks the ones the design does not
give. A rule change needs a test in `tests/test_decide.py` (what the list says)
or `tests/test_ledger.py` (what is at home).
