# Dashboard: what each figure counts

What each figure on the dashboard counts and which period it covers. For
what to do with the screen, see [the dashboard](../using/dashboard.md).

## The period

| Choice         | Range                               | In the address bar         |
| -------------- | ----------------------------------- | -------------------------- |
| This month     | The whole current month             | `?period=this-month`       |
| Last month     | The whole previous calendar month   | `?period=last-month`       |
| Last 30 days   | Rolling, ending today               | `?period=last-30-days`     |
| Last 90 days   | Rolling, ending today               | `?period=last-90-days`     |
| All time       | Every transaction up to today       | `?period=all-time`         |
| Specific dates | Two dates you choose, both included | `?period=custom&from=&to=` |

The period governs the three figures, **Recent transactions**, **Breakdown
by type** and **Budget tracking**. It does **not** govern [**To do**](#to-do), nor **Upcoming bills** and the
**Cash-flow forecast**, which are described at the bottom of this page.

## The three figures

| Figure         | What it is                                                            |
| -------------- | --------------------------------------------------------------------- |
| Income         | Every incoming amount in the period except linked transfers, added up |
| Expenses       | Every outgoing amount in the period except linked transfers, added up |
| Period balance | Income minus expenses                                                 |

Income and Expenses leave out **linked transfers** and transactions whose own
nature is set to **Transfer**, as on
[reports](./reports.md#the-six-figures), and so do the **Breakdown by type**
panel and the unusual-spending line; a line under the three figures says so
when the period holds one. Budget progress and budget alerts still count
them.

Both totals are positive numbers, and the balance is their difference, so a
month where you spent more than you took in shows a negative balance in red.

**Splits count as their parts.** A transaction split three ways contributes
its three amounts, which add up to the transaction, so no total changes by
splitting. See the
[split reference](./split-transactions.md#what-a-split-changes-elsewhere).

## Currency

Every figure on the dashboard is in your **base currency**.

| A transaction in another currency | What the figures do                                        |
| --------------------------------- | ---------------------------------------------------------- |
| Has a rate for its date           | Converted at that rate; a line marked ≈ counts these items |
| Has no rate for its date          | Left out; a line counts it and links to **Exchange rates** |

A budget in another currency than the base is left out of **Budget
tracking** and counted on the same line. A checking account in another
currency counts in the forecast's starting balance at today's rate. See the
[currencies reference](./currencies.md#which-rate-converts-an-amount).

## To do

The lines come in this order:

| Line                      | When it appears                                                  | Action        |
| ------------------------- | ---------------------------------------------------------------- | ------------- |
| Bank access ended         | The bank refused the access, or its end date is past             | Renew         |
| Low balance               | A checking account is under the amount set in the alert settings | View account  |
| Budget over its limit     | A category spent more than its budget, the largest overrun first | View expenses |
| Bank access ending        | The access ends within seven days                                | Renew         |
| Budget close to its limit | A category reached 80% of its budget, the closest first          | View expenses |
| Changed recurring charge  | A recurring charge arrived this month at a new amount            | Check         |
| Unusual spending          | A category is well above its own usual level                     | View expenses |
| Transactions to classify  | At least one transaction has the Unclassified nature             | Classify      |

The budget and spending lines cover the **current month**, whatever period is
selected. The list shows the first three lines; **See all** shows the others in
place. Select the **To do** heading to fold the list; the
browser remembers it. The number beside the heading counts every line. It is
red when a line is over its limit, too low or ended, amber when one soon will
be, and grey otherwise. When the list holds nothing, it says **Nothing to do**.

**Bank access and low balance follow the same rules as [Alerts](../using/alerts.md).**
A bank access is listed even when its alert is off. A low balance needs the
amount set in the alert settings. No bank access is
listed when bank sync is off on the server.

**A category is listed once.** One already listed for its budget gives no
unusual spending line. **View expenses** opens the transactions list with
this month's expenses in that category.

**Unusual spending compares this month so far with a typical month**: the
median of the last three months, which is the middle one of the three. The
line appears only when each of those three months has spending recorded, and
when this month's figure is at least 20.00 and at least 30% above that
median, unless you [choose other values or turn it off](../using/alerts.md#choose-your-alerts). It names one category, the one furthest above among those not
already listed for their budget, and gives both
figures. A category with no spending in two of the three months has a
typical month of zero and is not flagged. The line is not computed when any
of the four months left out a transaction for want of an exchange rate.
Selecting it opens the transactions list filtered to that category.

**Changed recurring charge names a bill or subscription that charged a new
amount this month.** The stream is one that **Upcoming bills** has seen charge
at least three times. The line appears when the new charge is on time and
between half and twice the usual amount, and only once the usual charge can no
longer arrive, a few days after its expected date. It gives the merchant, the
new amount and its date, and what the stream charged the previous times. It
does not say why the amount changed. Selecting it opens the transactions list
with those charges. A stream you excluded in **Upcoming bills**, or a charge
you marked there as paid or ignored, gives no line.

**Transactions to classify** counts every transaction whose nature is Unclassified, across all dates, and opens
the **To classify** view of the transactions list.

**Late payments** adds a line only while the **Upcoming bills** block is
[hidden](#layout), since the block already counts them. It comes after the
budgets over their limit and opens **Upcoming bills**.

## Layout

| Part                                                                                                                               | Can move | Can be hidden |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------- |
| The three figures, **To do**                                                                                                       | No       | No            |
| **Recent transactions**, **Breakdown by type**, **Budget tracking**, **Savings goals**, **Upcoming bills**, **Cash-flow forecast** | Yes      | Yes           |

The layout belongs to the account, so it is the same on every device, and a
[backup](./backup-restore.md) carries it.

On a computer, the blocks sit on a grid of 12 columns. A block is at least 4
columns wide, and at least as tall as it needs to say something. Blocks rise to
fill the space above them, so there is never an overlap. A block given less
height lists fewer lines.

A phone, an upright tablet and a narrow window have one column. The order there is
separate: changing it leaves the grid as it is. Until it is changed, it follows
the grid from top to bottom. A block taken off the page is off on both.

### Keys while editing the layout

| Key                    | What it does                                         |
| ---------------------- | ---------------------------------------------------- |
| **Tab**                | Goes to the next block, or to its buttons            |
| Arrow keys             | Move the block                                       |
| **Shift** + arrow keys | Make the block wider, narrower, taller or shorter    |
| **Delete**, Backspace  | Takes the block off the page                         |
| **Escape**             | Cancels a drag in progress, or closes the side panel |

A block that a later version adds is shown: in its default columns under the
others on a grid that was changed, in its default place on one that was not. Until a layout is saved, the dashboard follows the default one, and
saving the default layout goes back to that.

## Recent transactions

| Where    | Rows |
| -------- | ---- |
| Computer | 10   |
| Phone    | 5    |

Newest first, from the selected period. **View all** goes to the full
transactions list.

## Breakdown by type

Collapsed when the page loads. Six lines, one per nature: **Actual
spending**, **Investments**, **Transfers**, **Refunds**, **Fees**,
**Unclassified**.

A transaction's nature comes from its category. The **Categories** page has
a **Type** column and is where the mapping is changed, so a savings transfer
only counts as a transfer once its category says so.

## Budget tracking

Shows **at most six** categories that have a budget, ordered alphabetically
by the category's name. **Manage** opens the **Budgets** page, which shows
all of them.

The card needs a whole month. For any period that is not a single calendar
month it reads _Available for a full monthly period._

A category counts as **over** once spending passes its limit. A category set
to carry unspent money forward shows the amount it carried over. See
[budgets](../using/budgets.md).

## Savings goals

Shows **at most two** goals, and grows a **See all** link once there are
more. Goals live on the **Net worth** page, which is where they are created
and where all of them are listed.

## Upcoming bills

The next payments due, from recurring flows detected in your own history and
the recurring payments you declared. The total underneath covers a **rolling
30 days from today**. Its label says so, and opens the choice between the next 7, 30 and 90 days,
which this browser keeps. The list, at most five payments, and the total both follow it. A badge beside the title appears
only when at least one bill is overdue, and counts them. **See all upcoming
bills** opens the full list.

## Cash-flow forecast

Projects a balance to the **end of the current month**, which is a different
window from the rolling total above it. The two agree only by coincidence.
The card shows, in order, the estimated balance on the last day of the
month as a range, the forecast itself with the change from today, and the
curve. With too little history or a balance that is out of date, one figure
replaces the range and the **i** says why. See
[the end-of-month range](./cash-flow-forecast.md#the-end-of-month-range).

The projection starts from the total of your **checking** net worth
accounts. Savings, investment and debt accounts are deliberately left out:
the forecast is about day-to-day cash. With no checking account recorded,
the curve starts from zero and shows the net movement rather than a real
balance.

The chart carries a table of the same figures for a screen reader, one row
per day, each marked **Realized** or **Projected**, with the range of a
projected day and the flow that moves the line.

## Related

- [Splitting a transaction](../using/split-transactions.md), and why a split
  changes no total.
- [The transactions screen](../using/transactions.md), which every **View
  expenses** and **View all** link opens.
- [The cash-flow forecast](./cash-flow-forecast.md), for what feeds the
  projection.
