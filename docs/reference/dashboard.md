# Dashboard: what each figure counts

Every figure here was checked against a running instance, not recalled. For
what to do with the screen, see [the dashboard](../using/dashboard.md).

## The period

| Choice         | Range                               | In the address bar         |
| -------------- | ----------------------------------- | -------------------------- |
| This month     | 1st of the current month to today   | `?period=this-month`       |
| Last month     | The whole previous calendar month   | `?period=last-month`       |
| Last 30 days   | Rolling, ending today               | `?period=last-30-days`     |
| Last 90 days   | Rolling, ending today               | `?period=last-90-days`     |
| All time       | Every transaction                   | `?period=all-time`         |
| Specific dates | Two dates you choose, both included | `?period=custom&from=&to=` |

The period governs the three figures, Insights, Recent transactions, Real
analysis and Budget tracking. It does **not** govern Upcoming bills or the
Cash-flow forecast, which are described at the bottom of this page.

## The three figures

| Figure         | What it is                                                            |
| -------------- | --------------------------------------------------------------------- |
| Income         | Every incoming amount in the period except linked transfers, added up |
| Expenses       | Every outgoing amount in the period except linked transfers, added up |
| Period balance | Income minus expenses                                                 |

Income and Expenses leave out **linked transfers**, as on
[reports](./reports.md#the-six-figures), and so do the **Real analysis** panel and
the unusual-spending insight; a line under the three figures says so when
the period holds one. Budget progress and budget alerts still count them.

Both totals are positive numbers, and the balance is their difference, so a
month where you took in more than you spent shows a positive balance in
green.

**Splits count as their parts.** A transaction split three ways contributes
its three amounts, which add up to the transaction, so no total changes by
splitting. See the
[split reference](./split-transactions.md#what-a-split-changes-elsewhere).

## Insights

| Item                     | When it appears                                       |
| ------------------------ | ----------------------------------------------------- |
| Budget alert             | A category with a budget is over it, or near it       |
| Changed recurring charge | A recurring charge arrived this month at a new amount |
| Unusual spending         | A category is well above its own usual level          |

**Unusual spending compares this month so far with a typical month**: the
median of the last three months, which is the middle one of the three. The
line appears only when each of those three months has spending recorded, and
when this month's figure is at least 20.00 and at least 30% above that
median. It names one category, the one furthest above, and gives both
figures. A category with no spending in two of the three months has a
typical month of zero and is not flagged.

**Changed recurring charge names a bill or subscription that charged a new
amount this month.** The stream is one that **Upcoming bills** has seen charge
at least three times. The line appears when the new charge is on time and
between half and twice the usual amount, and only once the usual charge can no
longer arrive, a few days after its expected date. It gives the merchant, the
new amount and its date, and what the stream charged the previous times. It
does not say why the amount changed. Selecting it opens the transactions list
with those charges. A stream you excluded in **Upcoming bills**, or a charge
you marked there as paid or ignored, gives no line.

**The panel shows at most three money lines**, in this order: budget alerts,
the changed recurring charge, unusual spending. The unusual-spending line is
the one left out when the panel is full.

**The badge counts budget alerts only.** A panel holding two budget alerts
and one unusual-spending line reads `2 to review`, because the third item is
not an alert. When there is no alert at all, no badge is shown.

A budget alert states the spend, the limit, and how many days are left in
the month. One that is near its limit rather than past it also gives the
daily pace that would keep it under. **View category** opens the
transactions list filtered to that category.

## Recent transactions

| Where    | Rows |
| -------- | ---- |
| Computer | 10   |
| Phone    | 5    |

Newest first. **View all** goes to the full transactions list.

## Real analysis

Six lines, one per nature: **Actual spending**, **Investments**,
**Transfers**, **Refunds**, **Fees**, **Unclassified**. The badge counts how
many are not zero.

A transaction's nature comes from its category. The **Categories** page has
a Nature column and is where the mapping is changed, so a savings transfer
only counts as a transfer once its category says so.

## Budget tracking

Shows **at most six** categories that have a budget, ordered by the
category's **stored** name.

That ordering is worth knowing if you read the app in English, because the
14 categories BudgetPilot creates for you are stored under their French
names and translated on screen. So the six you see are the first six
alphabetically in French, which in English looks like no order at all:
Subscriptions, Groceries, Housing, Leisure, Dining out, Health. **Manage**
opens the Budgets page, which shows all of them.

A category counts as **over** once spending passes its limit.

## Savings goals

Shows **at most two** goals, and grows a **See all** link once there are
more. Goals live on the **Net worth** page, which is where they are created
and where all of them are listed.

## Upcoming bills

The next payments due, from recurring flows detected in your own history.
The total underneath covers a **rolling 30 days from today**, and the label
says so. **See all upcoming bills** opens the full list.

## Cash-flow forecast

Projects a balance to the **end of the current month**, which is a different
window from the 30-day total above it. The two agree only by coincidence.

The projection starts from the total of your **checking** net worth
accounts. Savings, investment and debt accounts are deliberately left out:
the forecast is about day-to-day cash. With no checking account recorded,
the curve starts from zero and shows the net movement rather than a real
balance.

The chart carries a table of the same figures for a screen reader, one row
per day, each marked **Realized** or **Projected**, naming the flow that
moves the line.

## Related

- [Splitting a transaction](../using/split-transactions.md), and why a split
  changes no total.
- [The transactions screen](../using/transactions.md), which every **View
  category** and **View all** link opens.
