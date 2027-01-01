# Budgets: thresholds and totals

For anyone checking how a budget figure is worked out. For the steps, see
[budgets](../using/budgets.md).

## What a budget is

One **monthly limit** on one **category**. It recurs: the amount applies to
every month until you change or delete it. The page always shows the current
month, named under the title.

A budget is in the member's [base currency](./currencies.md). A budget saved in
a former base currency is listed apart, under **In another currency**, and
left out of the totals until it is saved again for the same category.

## The four states

| State      | Condition                   | On the card                         |
| ---------- | --------------------------- | ----------------------------------- |
| Over       | Above the limit, which wins | The amount **over**, and a red bar  |
| Near limit | 80% of the limit or more    | The badge **Near limit**, amber bar |
| Used up    | Exactly the limit           | The badge **Used up**, amber bar    |
| Under      | Below 80% of the limit      | The amount **left**, and no badge   |

The cards are listed in that order. Within a state, they are sorted by category.

The 80% boundary was measured rather than read: €50.10 against a €63.00
limit is 79.5% and shows no badge; the same €50.10 against €62.00 is 80.8% and
shows **Near limit**.

## The card at the top

| Figure                    | What it counts                                      |
| ------------------------- | --------------------------------------------------- |
| Left to spend this month  | Total budget minus spent, below zero once over      |
| Spent in these categories | Spending this month in **budgeted categories only** |
| Total budget              | The sum of every limit, carried amounts included    |
| _n_% used                 | Spent over total budget, rounded, 100% at most      |

**Spent in these categories is not your total spending.** Spending in a
category with no budget is not in it. The card answers "how am I doing
against the limits I set", nothing wider.

## Amounts

Both decimal separators are accepted on entry. `60.00` and `60,00` both
store sixty, in either language. When you edit a budget, the field shows the
stored amount with the decimal separator of the interface language.

## Carry-over

| Item               | Rule                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------- |
| Switch             | **Carry unspent to next month**, in the budget dialog. Off by default                     |
| Start              | The month the box is ticked. That month receives nothing                                  |
| Carried amount     | Each month from the start leaves `limit + carried in - spent`, at least 0                 |
| Overspend          | Never carried. A month over its limit passes on 0                                         |
| Effect on the card | The limit includes the carried amount, and the card says _Includes {amount} carried over_ |
| New amount         | Saving a different amount restarts the carry from the current month                       |
| Unticking          | Stops the carry. Ticking again starts from the current month                              |
| Past limits        | A past month is read at the current limit: limits are not versioned                       |

The dashboard's Budget tracking card reads the same carried amount.

## Fill from history

| Item                   | Rule                                                                                                                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proposed limit         | The monthly average, or the category's recurring payments spread over a month when they are higher. Rounded up to a whole unit                                                           |
| Months averaged        | The last 3 or 6 full months. The current month, and a first month your history only partly covers, are left out. The proposal names the months it used                                   |
| Partly covered         | A month whose first transaction comes after the 1st. A statement gives the dates of its transactions, not the day it starts, so the app cannot tell a quiet first day from a missing one |
| Period choice          | Each choice shows the number of months it averages. There is no choice while a longer period would use the same months                                                                   |
| Uncategorized expenses | Not in any proposal. The proposal says how many there are in those months. Linked transfers, and expenses you gave a type other than spending or fees, are not in that number            |
| Recurring rows         | Say _Recurring payments_ when that figure is the one used                                                                                                                                |
| Left out               | Categories given a type other than spending or fees, a budget kept in another currency, and a limit already at the proposed amount                                                       |
| Saving                 | Refused as a whole if a figure changed since the page loaded. The proposal then refreshes                                                                                                |

## What counts towards a budget

Spending in the category, over the current month, in the base currency. A
transaction in another currency counts at the rate of its date, or is left out
and counted in the notice if it has no rate.

**Split transactions count per part.** A transaction split between two
categories charges each budget its own share, never the whole amount to
either. See the
[split reference](./split-transactions.md#what-a-split-changes-elsewhere).

## Deleting

Deleting a budget removes the limit only. No transaction is modified, and no
spending history changes. Both breakpoints ask for confirmation first, and
the confirmation names the category.

## Related

- [The dashboard](./dashboard.md), whose Budget tracking card shows up to
  six budgets and whose **To do** list uses these same thresholds.
- [Splitting a transaction](../using/split-transactions.md).
