# Budgets

For anyone who wants a monthly limit per category.

A budget is a monthly limit on one category. Set one, and the app tells you
where you stand against it, every month, without you entering anything again.

![The budgets page: a dark card with Left to spend this month in large, then Spent in these categories, Total budget and the percentage used, above one card per budget, each led by what is left](../screenshots/budgets/overview-desktop.png)

## Set a budget

1. Go to **Budgets** and press **New budget**, or **Create my first budget** if you
   have none yet.
2. Pick a **Category**.
3. Type a **Monthly amount**.
4. Optional: tick **Carry unspent to next month** (see below).
5. Press **Save**.

![The New budget dialog, with a Category field, a Monthly amount field, the Carry unspent to next month box, and Save](../screenshots/budgets/new-budget-desktop.png)

A category has one budget. If it already has one, **Save** is refused and
**Edit it** opens the existing budget.

The dialog calls it a _recurring monthly envelope_, and that is exactly what
it is: one amount that applies to every month, not a figure you re-enter in
September. The page always shows the current month, named under the title.

Either decimal separator works. `60.00` and `60,00` are both accepted and
both store sixty, whichever language you read the app in. The amount is in
your [base currency](./currencies.md).

## Fill your budgets from history

The app can propose a limit for every category, from what you really spent.

1. On **Budgets**, select **Fill from history**. If you have no budget yet, the
   proposal is already on the page, as soon as there is something to propose.
2. Check the months used, named above the list. With more than three full months
   of history, choose a longer period in **Average over**, up to six months.
3. Clear the rows you do not want. **Changes** lists the budgets you already
   have, with their current limit. **New budgets** lists the others.
4. Select **Save**, which says how many budgets it saves.

![The proposal made from history: the budgets that change, then the new ones, each with a box and an amount](../screenshots/budgets/fill-from-history-desktop.png)

If the page says that uncategorized expenses are left out, select
**Classify** to give them a category first, so that the next proposal can count them.

Nothing changes until you save. A budget that carries its unspent balance is
left out at first, because a new limit
[restarts its carry](#carry-what-you-did-not-spend).

Until your history covers one whole calendar month, the app can only propose your
recurring payments.
[How each amount is worked out](../reference/budgets.md#fill-from-history).

## Carry what you did not spend

Tick **Carry unspent to next month** and what is left of a month's limit is
added to the next month's. With a 100 limit and 60 spent in May, June's limit
is 140, and the card says _Includes 40 carried over_.

![The Edit budget dialog for Groceries, with Carry unspent to next month ticked](../screenshots/budgets/carry-over-desktop.png)

- **It starts the month you tick it.** That month receives nothing; the
  following month receives what it left.
- **An overspend is never carried.** A month over its limit passes on nothing,
  and the next month starts from its own limit.
- **Changing the amount starts the carry again** from the current month, so
  past months are not re-read at the new figure.
- **Unticking it** stops the carry at once.

## Read a budget

Each card leads with what is left to spend this month, or with how far over
you are. Under the bar, it shows what you spent of the limit.

The budgets that need a look come first:

| Order | The card shows                            | Meaning                               |
| ----- | ----------------------------------------- | ------------------------------------- |
| 1     | An amount **over**, in red, and a red bar | Past the limit                        |
| 2     | A **Near limit** badge and an amber bar   | 80% of the limit or more, not past it |
| 3     | An amount **left**, and no badge          | Under 80% of the limit                |

The dark card at the top does the same for all your budgets together: **Left to
spend this month** is the sum of your limits minus what you spent. It goes below
zero once you spent more than all of them.

**Spent in these categories** adds up **only the
categories you have budgeted**. It
is not your total spending for the month, and it is not meant to be: it
answers "how am I doing against the limits I set", so a month where you
spend nothing outside your budgets and a month where you spend a great deal
outside them can show the same figure.

## Change or remove one

The **⋮** menu on a card holds **Edit** and **Delete**. **Edit** opens the
same dialog with the current amount filled in, and **Update** replaces it.

![The Edit budget dialog with Transport and its current amount filled in](../screenshots/budgets/edit-budget-desktop.png)

**Delete** asks before it does anything.

![A confirmation reading "Delete budget “Dining out”?" with the note "This action is irreversible", offering Cancel and Delete](../screenshots/budgets/delete-confirm-desktop.png)

Deleting a budget removes the limit. It never touches a transaction, so
nothing about your spending history changes, and setting the budget again
later picks the same figures back up.

## On a phone

![The budgets page on a phone: the dark card with what is left to spend, then one card per budget, each with its ⋮ menu](../screenshots/budgets/overview-mobile.png)

The page is the same on a phone. **New budget** spans the width of the screen,
under the title.

## Where else budgets show up

- **The dashboard** carries a Budget tracking card with up to six of them,
  and a line in its **To do** list when one is over or near its limit. See
  [the dashboard](./dashboard.md).
- **Split transactions** count per part, so splitting an 80.00 € shop
  between Groceries and Shopping charges each budget its own share. See
  [splitting a transaction](./split-transactions.md).

---

For the exact thresholds and what the card at the top counts, see the
[budgets reference](../reference/budgets.md).
