# The dashboard

The first screen after you sign in. It answers three questions about one
period of time: what came in, what went out, and what is still coming. It
also lists what needs your attention this month.

![The dashboard, showing income, expenses and period balance across the top, the To do list under them, recent transactions on the left, and budget tracking, savings goals, upcoming bills and a cash-flow forecast down the right](../screenshots/dashboard/overview-desktop.png)

The period selector at the top right sets what most of the screen covers.
**To do** and the two cards about the future do not follow it. Both exceptions are explained below.

On a computer, the column on the left leads to every other page. It
[collapses to its icons](./account.md#make-room-on-a-computer) when you want
more room.

## Change the period

The selector opens a panel. Pick one of its five shortcuts:

| Choice       | What it covers                                                   |
| ------------ | ---------------------------------------------------------------- |
| This month   | The whole current month, transactions dated later in it included |
| Last month   | The whole of the previous calendar month                         |
| Last 30 days | A rolling window ending today                                    |
| Last 90 days | A rolling window ending today                                    |
| All time     | Every transaction up to today                                    |

For any other range, click its first day and then its last day in the
calendar, or type them in **From** and **To** under **Specific dates**, as
`dd/mm/yyyy`.

A shortcut or a range only fills the panel. Select **Apply** (**Apply the
period** on a phone), and the line under the title states the range you
chose. **All periods** at the top of the panel goes back to the default.

![The dashboard header with a custom period active, reading "From 2026-10-01 to 2026-11-30 · 23 transactions", with the period control showing the two dates](../screenshots/dashboard/custom-period-desktop.png)

The chosen period is in the address bar, so you can bookmark a period you
look at often. A custom range looks like
`/?period=custom&from=2026-06-01&to=2026-07-31`.

If the page says **Your data is in another period**, for example after you
imported an old statement, select **Show the full period**.

## Read the three figures

**Income** and **Expenses** are the money in and the money out over the
period. **Period balance** is the difference: income minus expenses. It
turns red when you spent more than you took in.

Every figure is in your base currency. A transaction in another currency is
converted at the exchange rate of its own date, and a line under the figures
says how many were converted. A transaction with no rate for its date is
left out, and the line under the figures counts it and links to
**Exchange rates**. See [read a converted total](./currencies.md#read-a-converted-total).

A transfer you linked between two of your accounts, or a transaction whose own
nature you set to **Transfer**, counts in none of the three figures. See
[linking a transfer between your accounts](./transactions.md#linking-a-transfer-between-your-accounts).

The line under the title says how many transactions the period holds,
linked transfers included, so you can check a figure that looks wrong
against a count.

A split transaction counts as its parts, not as one payment, so an 80.00 €
supermarket trip split between Groceries and Shopping adds 80.00 € to
Expenses and contributes to two different categories. See
[splitting a transaction](./split-transactions.md).

## Do what is waiting

**To do** sits under the three figures. Each line says what it is about,
its state, and the action that settles it. Select a line to go where you can
act. The most urgent lines come first, and **See all** shows the rest.
Select the **To do** heading to fold the list: its number stays in view.

![The To do list, three lines under a red heading: Dining out over by €35.50, Transport with €11.90 remaining, and Shopping above its usual amount, each with the action View expenses](../screenshots/dashboard/insights-desktop.png)

It can hold these lines:

- **A bank access** that ended, or that ends within seven days. Until you
  renew it, no new transaction arrives from that bank.
- **A low balance**, when a checking account is under the amount you chose in
  [the alert settings](./alerts.md). Without an amount, this line never
  shows.
- **A budget**, when a category is over its limit or close to it. The line
  opens this month's expenses in that category.
- **A changed recurring charge**, when a bill or subscription charged a new
  amount this month.
- **Unusual spending**, when one category is much higher than in a typical
  month of the last three. A category already listed for its budget is not
  listed twice.
- **Transactions to classify**, the number of transactions that still have
  no category.

The budget and spending lines cover the current month, whatever period you
chose. **Transactions to classify** counts every date. When nothing is waiting,
the list says **Nothing to do**.

## See where the money really went

**Breakdown by type** splits the period by _nature_ rather than by
category. Select it to open it.

![The Breakdown by type panel, open: one line each for actual spending, investments, transfers, refunds, fees and unclassified](../screenshots/dashboard/nature-analysis-desktop.png)

This is the answer to "I did not spend that much this month". Moving money
to a savings account is not spending, and neither is a refund landing back
in your account, but both move through your transactions.

Nature comes from the categories you have mapped, so a transfer only counts
as one if its category is mapped to Transfer. You map them on the
**Categories** page. See [categories](./categories.md#set-the-type).

## Check what is still coming

Two cards at the bottom right look ahead instead of back, and they do not
follow the period selector.

**Upcoming bills** lists what is due next, from the recurring payments the
app detected in your history and the ones you declared on the
**Upcoming bills** page. The total underneath is for the **next 30 days**,
counted from today. Select that period to see the next 7 or 90 days instead.
A badge appears beside the title only when a bill is
overdue.

**Cash-flow forecast** leads with the estimated balance at the **end of the
current month**, as a range once enough past months can be compared, then the
change from today, then the curve getting there.
See [the cash-flow forecast](./cash-flow-forecast.md).

Those two windows are different on purpose, and the labels say which is
which. On the last day of a month they are as different as they get: the
forecast has almost nothing left to project while the total of the next 30 days
still holds a month of bills. If the two totals disagree, that is why.

## Choose what the page shows

The blocks under **To do** can change place and size, or leave the page.

On a computer:

1. Beside the **Dashboard** title, select the pencil, **Edit layout**.
2. Drag a block to where you want it. The others make room.
3. To change its size, pull one of its edges or corners.
4. To take a block off the page, point at it and select its cross.
5. To put one back, select **Add a block**. A panel opens on the right with
   every block, sorted by kind. Select a block, or drag it onto the page.
6. Select **Save**. **Cancel** leaves the page as it was, and the round arrow,
   **Default layout**, brings back the original one.

![The Edit layout screen: the dashboard's own cards, one of them selected with a handle at each corner, and on the right the Add a block panel, where Savings goals can be added](../screenshots/dashboard/edit-layout-desktop.png)

Without dragging: the three dots on a block hold its place, its width and its
height. The arrow keys do the same, see
[the keys](../reference/dashboard.md#keys-while-editing-the-layout).

On a phone, the blocks are one below the other, so the pencil opens a list of
their titles: drag one by its handle or use its arrows, and select the eye to
hide it. **Show** puts it back.

![The Edit layout screen on a phone: one line per block, each with a handle, two arrows and an eye, and a Hidden list holding Breakdown by type](../screenshots/dashboard/edit-layout-mobile.png)

The layout follows your account on every device. The three figures and **To do**
always stay at the top. When **Upcoming bills** is hidden, late payments are
listed in **To do** instead.

## On a phone

The same cards, stacked, with the navigation at the bottom of the screen.

![The dashboard on a phone: title, period selector, Add and Import buttons, the three figures in one card, and the start of the To do list](../screenshots/dashboard/overview-mobile.png)

**Recent transactions** is shorter here: five rows rather than the ten a
computer shows. **View all** opens the full list.

## Add or import from here

**Import**, in the header, goes to [the import screen](./imports.md) for a bank
file.

To add a single transaction, such as a payment in cash, follow these steps:

1. In the header, select **Add**. A form opens without leaving the page.
2. Choose **Expense** or **Income**.
3. Enter the date, a label and the amount, without a sign.
4. Choose a category. To write a few words about it, select **Add a note**.
5. Select **Add**. The transaction joins your list.

![The Add a transaction window filled in for an expense: date, label, amount and category](../screenshots/dashboard/add-transaction-desktop.png)

---

For the exact definition of every figure and the limits on each card, see
the [dashboard reference](../reference/dashboard.md).
