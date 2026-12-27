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

## The two empty states

| State                          | Condition                                               |
| ------------------------------ | ------------------------------------------------------- |
| **Not enough recurring flows** | No flow is confirmed with high or medium confidence     |
| **Dormant recurring flows**    | At least one such flow exists, and every one is dormant |

The curve is shown as soon as one flow feeds the projection.

Neither state offers a link. The card names the cause, and the curve
returns by itself once a flow qualifies.

## The three horizons

| Where                                    | Window                  |
| ---------------------------------------- | ----------------------- |
| The dashboard's forecast card            | To the end of the month |
| The **Forecast** tab of **Reports**      | Three months (90 days)  |
| The dashboard's **Upcoming bills** total | A rolling 30 days       |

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
