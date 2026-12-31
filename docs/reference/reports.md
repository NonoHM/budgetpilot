# Reports: what each figure counts

What each figure and table on the **Reports** page counts. For what to do
with the page, see [reports](../using/reports.md).

## Views

| Tab                | Address bar         | Follows the period |
| ------------------ | ------------------- | ------------------ |
| **Period**         | no `view` parameter | yes                |
| **Month by month** | `&view=monthly`     | no                 |
| **Forecast**       | `&view=forecast`    | no                 |

Any other `view` value opens **Period**.

## Period

The same five shortcuts as the dashboard, plus **Specific dates** with
**From** and **To**. The selector is shown on the **Period**
tab only.

## The six figures

| Figure        | What it is                                        | Comparison |
| ------------- | ------------------------------------------------- | ---------- |
| Income        | Money in over the period, linked transfers aside  | yes        |
| Expenses      | Money out over the period, linked transfers aside | yes        |
| Balance       | Income minus expenses                             | yes        |
| Savings rate  | The share of income not spent, if there is income | no         |
| Transactions  | How many transactions the period holds            | no         |
| Spent per day | Expenses spread over the days the period covers   | no         |

The three comparisons appear only when the period is **This month** or
**Last month**, and compare it with the month before. While a month is not
over, only the same days of the month before are read: on August 3, July 1 to 3.
On March 30, all of February. From the month's last day on, both months are
compared whole. A transaction dated after today counts in the figures and not in
the change. The balance names what it is compared with, in the form
`{change} vs {month}` or `{change} vs {days}`; income and expenses show the
change alone.

No comparison is shown for any other period, when the days compared with hold no
transaction, or when a transaction of either period was left out for want of a
rate.

**Linked transfers count in none of these figures**, nor in the spending
charts and tables below them. A linked transfer is two transactions, one
leaving an account of yours and one arriving in another, that you joined with
**Link** on the **Transactions** page. Each of the two leaves the period it is
dated in, so when both fall in the period, income and expenses drop by the
same amount and the balance stays the same. The number of transactions still
counts both. A transfer you have not linked counts on both sides at full size,
whatever its category, unless you set the nature of its transactions to
**Transfer**. When the period holds a linked transfer, a line under
the figures says so.

Budgets, the totals on the **Transactions** page, the projected balance, the
detected flows and upcoming bills still count linked transfers.

The arithmetic on the seeded instance: €2,850.00 income and €401.22 expenses
give a €2,448.78 balance and an 86% savings rate; €401.22 over the 31 days
of the month is €12.94 a day.

## Currency

Every amount on the page is in your **base currency**. A transaction in
another currency is converted at the exchange rate of its own date. One with
no rate for its date is left out of every figure, chart and table. On each
view, lines count the converted items and the left-out ones among what that
view reads, and the second links to **Exchange rates**. The **Forecast** view
also counts checking accounts in another currency, and declared payments that
are not in the base currency. See the
[currencies reference](./currencies.md#which-rate-converts-an-amount).

## Key takeaways

At most four sentences, in this order, each only when it applies:

| Sentence                                      | When                                       |
| --------------------------------------------- | ------------------------------------------ |
| The period is in surplus, or in deficit       | Always                                     |
| The top spending category and its share       | The period has spending                    |
| How many recurring payments were detected     | The appendix lists at least one            |
| Part of the outflows are investments          | An investment amount is above zero         |
| No expense is recorded                        | No expense, and fewer than two lines above |
| Expenses are increasing, or decreasing/stable | A comparison is shown                      |

## Cash flow

The period's money as a flow diagram: income on the left, spending by
category on the right, and the difference as **Left over** or **Spent beyond
income**. It is built from the same amounts as the six figures, so the two
agree. Small categories are grouped under one node, labelled with how many
it holds.

## Spending by category

A donut with the period's total in the middle. The header states how many
categories it covers. Each share is rounded to a whole percentage, so the
listed shares need not add to exactly 100.

## Spending by type

The same spending split by nature rather than by category: actual spending,
investments, transfers, fees, and anything unclassified. Drawn only when at
least two of those are above zero. A linked transfer is in no share. The
transfers share holds outgoing amounts whose category maps to Transfer and
that you have not linked.

Nature comes from the category. The **Type** column on the **Categories**
page holds the mapping.

## Top categories

The **five** categories with the most spending in the period: the category, how
many transactions, and its share. Same figures as the donut.

## Largest expenses

The **five** largest single expenses of the period.

The **Label** column is the merchant with the category appended, so it agrees
with the **Category** column beside it.

## Appendix: detected recurring payments

Expenses within the period that share a label, a category and a similar
amount, at least twice. Up to five, the largest total first.

| Column      | What it holds                           |
| ----------- | --------------------------------------- |
| Label       | Merchant with the category appended     |
| Category    | The category                            |
| Occurrences | How many times it appears in the period |
| Last date   | The latest occurrence                   |
| Confidence  | Low, medium or high                     |
| Average     | The average amount                      |
| Total       | The sum of its occurrences              |

This table is separate from the forecast's detected flows, which look back
twelve months and also cover income.

## Forecast

A projection over **three months**, or one or six if you choose so above the curve, which is a different horizon from the
dashboard's card. The dashboard runs to the end of the current month; this
one runs further out. The two answer different questions and are not
expected to agree.

### Detected flows

What the projection is built from. The **i** beside the title states the rule:

- **at least three occurrences**, and
- **high or medium confidence**, where confidence measures how regular the
  rhythm and the amount are.

A recurring payment you declared on the **Upcoming bills** page is listed
with high confidence and feeds the projection whatever its number of
occurrences.

| Column         | What it holds                              |
| -------------- | ------------------------------------------ |
| Label          | Merchant with the stored category appended |
| Category       | The category                               |
| Cadence        | Weekly, monthly, and so on                 |
| Confidence     | High, medium or low                        |
| Average amount | Signed: income positive, expenses negative |

A flow absent from this table is absent from the projection. The usual
reason is that it has not happened three times yet.

## Month by month

Thirteen months: the twelve whole months before the current one, and the
current month marked **in progress**. The view ignores the selected period.

The line above the chart sums income and expenses over the **twelve whole
months** only, and counts the months where expenses were above income. The
list of months shows the latest six; **Show all months** shows all thirteen.
Each month opens the **Transactions** page filtered to that month.

## Related

- [The dashboard](./dashboard.md), whose forecast card uses a shorter
  horizon and whose Upcoming bills card uses a third one.
- [Budgets](./budgets.md), which are not shown on this page.
