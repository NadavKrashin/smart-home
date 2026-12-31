"""Household supplies: what to add to the next grocery order, and why.

Events go in (orders, invoices, deliveries, shelf readings), a list comes out.
There is no database, network or clock in here: the same events and the same
moment always give the same list, whatever order the events arrived in. That
is what makes a late invoice, a forwarded duplicate or a restart harmless.

    model.py     products, events and the tunable numbers (`Settings`)
    ledger.py    events -> what is at home and what is on its way
    forecast.py  how fast things are used, and when they run out
    decide.py    buy, check or skip, for one delivery
    load.py      a household file (JSON) -> products and events
    replay.py    past orders, one by one, using only what was known at the time

README.md here says how to run it and how a household file looks.
"""
