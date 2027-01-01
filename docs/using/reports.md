# Reports

One page that answers "where did the money go", with the comparisons and the
charts the dashboard has no room for.

![The period report: a dark card with the balance in large, then income and expenses, a line with the number of transactions, key takeaways, the cash flow, a spending-by-category donut, top categories and largest expenses side by side](../screenshots/reports/overview-desktop.png)

## Choose a view

Three tabs sit under the title:

- **Period**: the figures, charts and tables for the period you choose.
- **Month by month**: income and expenses for each of the last twelve whole
  months and the current one, whatever period you chose.
- **Forecast**: the projected balance over one, three or six months, and the flows it is
  built from.

The tab you choose is in the address bar, so a reload or a bookmark keeps
it.

## Choose a period

On the **Period** tab, the **Period** selector opens a panel with the same
shortcuts as the dashboard: this month, last month, the last 30 days, the
last 90 days and all time. You can also pick specific dates in the
calendar or type them in **From** and **To**. Select **Apply** to show
the report for that range.

## Read the six figures

The dark card leads with **Balance**, what came in minus what went out, then
shows **Income** and **Expenses**. When the period is this month or last month,
each of the three also says how much it changed from the month before. While a
month is not over, it is compared with the same days of the month before: on
August 3, with July 1 to 3. The days it is compared with are named under the
balance. Transactions dated later in the month count in the figures, not in
the change. Nothing is compared when those days hold no transaction.

Three more figures have no comparison:

- **The savings rate**, under the balance: the share of income you did not
  spend. It is left out when the period has no income.
- **The number of transactions**, on the line under the card.
- **The spending per day**, on the same line: the period's expenses spread over
  its days.

Every figure is in your base currency. A transaction in another currency is
converted at the rate of its date, or left out when no rate exists for that
date; a line under the figures says which. See
[read a converted total](./currencies.md#read-a-converted-total).

Money you move between your own accounts is not income or spending once you
link it, or once you set the nature of the transaction to **Transfer**. It is then
left out of every figure except the number of transactions, and of the spending
charts and tables below. The projected
balance and the detected flows still count it, because the money does leave
the account. A line under the figures says when the period holds one. To link
a transfer, see
[linking a transfer between your accounts](./transactions.md#linking-a-transfer-between-your-accounts).

## Key takeaways

Up to four sentences under the figures, in plain language: whether the period
is in surplus, which category took the largest share, and, when the period
is this month or last month, whether spending is rising or not, over the same
days as the figures above.

![Key takeaways, three sentences: the period is in surplus, Groceries is the top spending category, expenses are increasing](../screenshots/reports/takeaways-desktop.png)

They restate what the charts show. If you only read one part of this page,
read this one.

## Follow the cash flow

**Cash flow** draws the period's money as streams: what **Came in** on one
side, what **Went out** by category on the other, and what was **Left over**,
or **Spent beyond income** when expenses were larger.

## Visual analysis

**Spending by category** is a donut with the total in the middle and the
share of each category beside it. The header says how many categories the
period covers.

![Spending by category: a donut with the total in its middle, and each category with its share, Groceries first](../screenshots/reports/category-breakdown-desktop.png)

**Spending by type** answers a different question: how much of that was
really spending, as opposed to a transfer between your own accounts, an
investment or a fee. It appears only when the spending falls into at least
two types. A transfer you linked is not in it at all; one you have not linked
shows as a transfer if its category is mapped to Transfer.

## The two tables

**Top categories** repeats the donut as figures, for the five categories with
the most spending, adding how many transactions each one holds.

**Largest expenses** lists the five biggest single expenses of the period.

![Largest expenses: five rows, each with a merchant, a category and an amount](../screenshots/reports/largest-expenses-desktop.png)

In this table the **Label** column appends the transaction's category to the
merchant, so a row reads `Lidl - Groceries` with `Groceries` again in the
**Category** column beside it.

On a computer, select **Share** or **Amount** at the top of a table to turn its
order over, the smallest first.

Under the tables, **Appendix** lists **Detected recurring payments**: the
expenses that repeat within the period. On a computer, it sorts by
**Average** or **Total**.

## Read the forecast

The **Forecast** tab carries the same cash-flow forecast as the dashboard,
over **three months** instead of to the end of the month. Choose **1 month** or
**6 months** above the curve to change that; this browser keeps your choice. The
dotted part is the future; the marker is today.

Under it, **Detected flows** lists what the projection is built from, the
largest first. It shows three; **See all** opens the others. On a
computer, select **Average amount** to put the smallest first.

![Detected flows: three monthly flows, each with a category, a cadence, a confidence badge and an average amount](../screenshots/reports/detected-flows-desktop.png)

The **i** beside the title states the rule: only confirmed flows, meaning at
least three occurrences, with high or medium confidence, feed the
projection. Confidence is how regular the rhythm and the amount are. A
recurring payment you declared on the **Upcoming bills** page feeds it
without waiting for three occurrences.

This table is the place to check when a projection looks wrong. A payment
you expected that is not listed here is not in the projection either, and
the reason is nearly always that it has not happened three times yet. See
[the cash-flow forecast](./cash-flow-forecast.md).

## Compare months

The **Month by month** tab draws a pair of bars for each month: income and
expenses. The line above the chart totals the twelve whole months and counts
the months where expenses were above income. The current month is marked
**in progress** and is not in that total.

![The Month by month tab: the total of the last twelve whole months, a pair of bars per month, and the list of months](../screenshots/reports/months-desktop.png)

Each month in the list of months opens the transactions of that
month. **Show all months** lists every month instead of the latest six.

## On a phone

The same sections, stacked. The tables become cards, always the largest first.

![The period report on a phone: the three tabs, the period selector, the dark card with the balance, income and expenses, then the key takeaways](../screenshots/reports/overview-mobile.png)

---

For the exact definition of each figure, see the
[reports reference](../reference/reports.md).
