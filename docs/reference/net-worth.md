# Net worth: types, history and what reads it

Account types, how the history is kept, and what reads it. For the steps, see
[net worth](../using/net-worth.md).

## Account types

**Checking account**, **Savings**, **Investment**, **Real estate**,
**Other**, **Debt**.

The type is not decoration. One thing in the app reads it, and it is the
cash-flow forecast: see below.

## Balances and history

Balances are **entered by hand**. They are never derived from your
transactions, and nothing writes them for you.

Each account carries a **Value as of** date. Left empty it means today.
Every balance saved against a new date is kept, and the curve is drawn
through those points, so history is a record of what you entered rather than
a reconstruction.

Three rules decide what any point on the curve is worth.

| Rule               | What it means                                                                    |
| ------------------ | -------------------------------------------------------------------------------- |
| Newest wins        | An account's current balance is its newest saved balance, not the last one typed |
| Gaps carry forward | Between two saved balances, an account keeps the earlier one                     |
| Deletion is an end | A deleted account counts up to the day it was deleted, and not after             |

Together they mean a backdated balance adds a point to the past and leaves
today's total alone, and that the right-hand end of the curve always matches
the total at the top of the page.

## Currency

| What                    | Currency                                                         |
| ----------------------- | ---------------------------------------------------------------- |
| An account's balance    | The account's own, chosen at creation and fixed after            |
| The **Net worth** total | Your base currency, each account converted at today's rate       |
| A point on the curve    | Your base currency, each balance converted at that point's date  |
| An account with no rate | Left out of the total and the curve, and counted under the total |

The line under the total links to **Exchange rates**. See the
[currencies reference](./currencies.md#which-rate-converts-an-amount).

## The two views

| View               | Shows                                                           |
| ------------------ | --------------------------------------------------------------- |
| **Curve view**     | The total over time, and its change since the first point shown |
| **Breakdown view** | The total split by account type, as a share of assets           |

On the curve, the point being read (by hover, tap, drag or keyboard) replaces
the headline total with that point's value, and the line above the curve
with its date. Under the curve, **1M**, **3M**, **6M**, **1Y** and **All**
choose the span shown. A span is offered only when it would hold at least
two points and fewer than all of them.

Breakdown view carries a **Negative balances** line. Accounts in the red are
**already deducted** from the net worth total, and the line exists so that
is not deducted twice by a reader doing their own arithmetic.

## What the cash-flow forecast takes from here

The forecast's starting balance is the sum of your **checking** accounts
only, converted to your base currency at today's rate. Savings, investment,
real estate, other and debt accounts are left out, because the projection is
about day-to-day cash rather than wealth.

On the instance these figures come from, net worth is €10,250.00 while the
forecast anchors on €4,450.00, the checking account alone. Both are correct
and they answer different questions.

With no checking account recorded, the forecast has no anchor and shows net
movement from zero instead of a balance.

## Account actions

Each account is a card with a menu at its top right, named **Actions for**
{name}. It holds **Edit** and **Delete**. **Delete** asks for confirmation
and says that the account's history stays visible on the curve.

## Savings goals

| Tracking             | Progress comes from                    |
| -------------------- | -------------------------------------- |
| Manual               | An amount you type and update yourself |
| Linked to an account | The balance of a net worth account     |

The **Savings goals** section sits between the chart and the accounts. A
deadline is optional. Up to **two** goals appear on the dashboard, which
grows a **See all** link when there are more. See the
[savings goals reference](./savings-goals.md).

## Related

- [The dashboard](./dashboard.md), whose forecast anchors on the checking
  accounts described above and whose savings-goals card shows two.
- [Reports](./reports.md), whose three-month projection uses the same
  anchor.
