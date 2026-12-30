# Cash-flow forecast

A projection of your balance, built from payments the app has watched
happen more than once and from the recurring payments you declared. Nothing
is sent anywhere and no model is involved: it is arithmetic on your own
history.

![The cash-flow forecast card: the balance estimated for the end of the month as a range, the forecast and its difference from today, and a curve that turns dotted inside a grey band after a Today marker](../screenshots/forecast/card-desktop.png)

## Read the card

The dashboard card shows three things, in order:

- **The estimated balance** on the last day of the current month, as a
  range such as _€2,800 to 4,000_, or as one figure when no range can be
  given.
- **The forecast and the change from today**, the single most likely figure
  and what is expected to move before the end of the month. Negative means
  bills still to pay.
- **The curve**, solid up to today and dotted after it. The marker is
  today. The grey band around the dotted part is the range of each day.
  On a phone, slide a finger along the curve to read any day.

Amounts are in your base currency. See [read a converted total](./currencies.md#read-a-converted-total).

## Why a range

No forecast lands on the exact figure. To show by how much it can miss, the
app makes the same forecast again for each of the last 12 months, using only
what was known at that point of the month. It then compares each one with
what really happened. The largest misses, up and down, give the range.

The **i** beside the card's title says how many months were compared, and
about how often the end of the month falls inside the range. An unusual
month can still fall outside.

### When there is one figure instead

The **i** gives the reason:

| Reason                         | What to do                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------- |
| Too few past months            | Import older statements, or wait. Six comparable months are needed                |
| The checking balance is old    | On the **Net worth** page, enter today's balance and set **Value as of** to today |
| No recent transaction          | Import a recent statement                                                         |
| Too many transactions to check | Nothing. The forecast itself is unchanged                                         |

There is no range on the last day of the month either: nothing is left to
forecast.

## Where the starting balance comes from

The curve starts from the total of your **checking** accounts on the
**Net worth** page. Savings, investment, real estate and debt accounts are
left out on purpose: the question is whether you can cover what is coming,
not what you are worth. A checking account in another currency counts at
today's exchange rate.

With no checking account recorded, there is nothing to start from. The
curve then shows the **net movement** from zero rather than a real balance,
and a line above it says so. That is still useful for the shape, not for
the level. Recording one checking account fixes it.

## A longer look ahead

The **Forecast** tab of **Reports** carries the same projection over
**three months** instead of to the end of the current month. Choose **1 month** or **6 months** above
the curve to change that.

![The reports page's projected balance over three months, with a Today marker and a dotted future](../screenshots/forecast/reports-projection-desktop.png)

Underneath it, **Detected flows** lists exactly what the projection is built
from. That table is the place to look when a projection surprises you. See
[reports](./reports.md#read-the-forecast).

## What feeds it

A detected payment has to earn its way in:

- **at least three occurrences**, so a rhythm can be seen at all;
- **high or medium confidence**, meaning the rhythm and the amount are
  steady enough to extrapolate;
- and it has to be **recent**: a flow that has stopped happening stops
  being projected.

A recurring payment you declared on the **Upcoming bills** page feeds the
projection from the day you declare it, without waiting for three
occurrences. See [upcoming bills](./upcoming-bills.md).

Everything else counts only as part of your usual day-to-day spending, which
the projection spreads over the days ahead. A one-off purchase never enters
the projection as a payment of its own, which is why the forecast does not
react to a large one-off expense.

## When it says nothing

Two states replace the curve, and they mean different things.

**Not enough recurring flows**: no detected or declared flow meets the
conditions above. A new account is here, and so is an account whose spending
is genuinely irregular.

![The forecast card reading "Not enough recurring flows: at least 3 confirmed recurring flows (high or medium confidence) are needed to project a balance"](../screenshots/forecast/empty-not-enough-desktop.png)

**Dormant recurring flows**: flows were confirmed, and none of them has
recurred recently enough to be trusted. This is what an old database looks
like: the rent and the subscriptions are still in the history, but the
history stopped.

![The forecast card reading "Dormant recurring flows: detected recurring flows haven't resumed recently and no longer feed the projection"](../screenshots/forecast/empty-dormant-desktop.png)

To fix the first, import more history or declare your recurring payments.
To fix the second, import more **recent** history. Neither state offers a
link: the card says what is missing, and the curve comes back by itself once
a flow qualifies.

## What it is not

Not a budget, and not a warning system. It says what would happen if your
recent past repeated, plus the payments you told the app to expect.

---

For the exact gates and how the three windows relate, see the
[forecast reference](../reference/cash-flow-forecast.md).
