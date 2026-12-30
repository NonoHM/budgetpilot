# Cash-flow forecast: gates, anchor and horizons

What feeds the projection, where it starts, and which window each surface
covers. For what the card means, see
[the cash-flow forecast](../using/cash-flow-forecast.md).

## What feeds the projection

A **detected** flow, found in the last twelve months of transactions, feeds
it when it passes all three gates:

| Gate        | Value                               |
| ----------- | ----------------------------------- |
| Occurrences | **at least 3**                      |
| Confidence  | **high or medium**                  |
| Recency     | The flow must not have gone dormant |

The first two are stated by the app itself, above the **Detected flows**
table on the **Forecast** tab of **Reports** and in the empty card. A flow
that fails any of them can still be listed among the detected flows, and is
still excluded from the projection.

A **declared** recurring payment, entered on the **Upcoming bills** page,
counts as confirmed with high confidence and never goes dormant. It feeds
the projection whatever its number of occurrences. A detected flow that is
the same money as a declared one is replaced by it, so a payment counts
once. Only declared payments in your base currency are read.

Transactions that belong to no projected flow form the day-to-day residual:
the median of the weekly sums over the twelve months, spread over each day
ahead.

## The starting balance

The sum of your **checking** accounts on the **Net worth** page. Savings,
investment, real estate, other and debt are excluded.

A checking account in another currency than your base is converted at
today's exchange rate. One with no rate for today is left out, and the
dashboard and the **Forecast** tab of **Reports** count it in a line.

Measured on the documented fixture: net worth €10,250.00, forecast anchor
€4,450.00, the checking account alone.

With no checking account, the ledger starts at a relative zero and shows net
projected movement rather than a balance. A line above the curve says so:
_You don't have a checking account on file yet: these amounts show how your
money in and out evolves, not a real balance._ No figure is invented.

## The end-of-month range

The dashboard card shows the balance on the last day of the month as a range.
The **Forecast** tab of **Reports** keeps a single line.

For each of the last 12 complete months, the forecast is made again as of the
day that had the same number of days left as today. It reads only the
transactions dated up to that day, over the twelve months before it, and the
payments declared by then. The gap between that forecast and the real
movements is kept for each day.

The lower bound is the forecast plus the lowest gap, the upper bound the
forecast plus the highest one. The forecast itself is always inside. The two
bounds on the card are rounded outward, to a step of at most a tenth of the
range's width and at least one currency unit.

| Rule                     | Value                                                                        |
| ------------------------ | ---------------------------------------------------------------------------- |
| Months compared          | Up to **12**, at least **6**                                                 |
| A month counts           | When it and each of the three months before it hold at least one transaction |
| History read             | **25 months**                                                                |
| Largest history replayed | **20,000** transactions, or 400,000 transactions times declared payments     |

### How often the balance falls inside

With _n_ months compared, the theory gives (n - 1) / (n + 1), provided that
the coming month behaves like the past ones: 71% for 6 months, 80% for 9, 85%
for 12. The card rounds this down to a number of times in 10.

This was measured on 240 made-up households over 12 months each, not on real
accounts: 67% to 74% with 6 months, 76% to 83% with 9, and 81% to 88% with 12.
Households whose spending keeps rising are at the low end.

### When one figure is shown instead

The first condition that applies is the one named behind the **i**:

| Condition             | Exactly                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Balance out of date   | A transaction is dated after the last recorded balance of the checking account that it belongs to, or after the latest checking balance if its account is linked to none |
| No recent transaction | None for longer than the longest silence in the history, which is taken between 7 and 31 days                                                                            |
| Too much to replay    | The history is over the limit above                                                                                                                                      |
| Too few months        | Fewer than 6 months can be compared                                                                                                                                      |

On the last day of the month, or when every month compared ended exactly on
its forecast, one figure is shown without a reason.

A balance saved again with the same amount counts as recorded on the day set in
**Value as of**. Without a day, saving the same amount records nothing.

### Limits

- Transactions with no exchange rate are left out of the comparison, as they are
  left out of the forecast.
- A declared payment that was edited since is replayed as it is now, and a
  deleted one is not replayed.
- A synced account whose bank sends no dated, booked balance keeps the date
  of the last change of its balance, so the balance can be reported as out of
  date although it is right.

## The two empty states

| State                          | Condition                                               |
| ------------------------------ | ------------------------------------------------------- |
| **Not enough recurring flows** | No flow is confirmed with high or medium confidence     |
| **Dormant recurring flows**    | At least one such flow exists, and every one is dormant |

The curve is shown as soon as one flow feeds the projection.

Neither state offers a link. The card names the cause, and the curve
returns by itself once a flow qualifies.

## The three horizons

| Where                                    | Window                                           |
| ---------------------------------------- | ------------------------------------------------ |
| The dashboard's forecast card            | To the end of the month                          |
| The **Forecast** tab of **Reports**      | Three months (90 days), or one (30) or six (180) |
| The dashboard's **Upcoming bills** total | A rolling 30 days, or 7 or 90                    |

The last two are chosen on the screen itself and kept by the browser.

Three different questions. Two of them coincide on the documented fixture
because of when the bills fall, which is a property of that data and not a
rule.

## Currency

Every amount on the curve and in the table is in your **base currency**.
Transactions in another currency are converted at the rate of their date
before flows are detected; one with no rate is left out.

## Determinism

No machine learning and no network call. The projection is derived from
your own transactions and declarations, so the same data produces the same
curve.

## Related

- [Upcoming bills](./upcoming-bills.md), the same flows presented as a
  month's list, and where you declare a recurring payment.
- [Reports](./reports.md#forecast), whose **Detected flows** table names
  every flow with its cadence and confidence.
- [Net worth](./net-worth.md), where the checking accounts that anchor the
  projection are maintained.
