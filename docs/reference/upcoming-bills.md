# Upcoming bills: badges, totals and windows

For anyone checking what a row, a badge or the headline means. For what
to do with the page, see [upcoming bills](../using/upcoming-bills.md).

## Where the rows come from

Two sources:

- **Detected**: repeating payments found in your own transactions.
- **Declared**: recurring payments you add with **Add recurring payment**.

## Confidence

A badge is shown only for the exception. A confirmed detected flow wears none.

| Badge            | Meaning                                       | In the total |
| ---------------- | --------------------------------------------- | ------------ |
| _(none)_         | Confirmed rhythm, high confidence             | yes          |
| **Likely**       | Confirmed rhythm, medium confidence           | yes          |
| **Uncertain**    | Detected, but the rhythm or the amount varies | **no**       |
| **Added by you** | A recurring payment you declared              | yes          |

An uncertain row states `excluded from total` under its amount, so the
omission is visible on the row rather than only in the headline.

## Status

A status is told by the group a row sits in. An overdue row also says how many
days late it is, and an occurrence that was set aside wears **Ignored**.

| Group                                                   | Rows                                                    |
| ------------------------------------------------------- | ------------------------------------------------------- |
| **Overdue**                                             | Past their day with no payment found                    |
| **Within 7 days**                                       | From today to 7 days ahead                              |
| **Later in** the month                                  | Further ahead                                           |
| **Estimated date passed**                               | **Uncertain** rows past their day, never called overdue |
| **Settled this month**, or **Settled in** another month | Paid, received, marked as paid, or ignored              |

On a month still to come, an ignored row stays with the open ones, struck through.

Each group shows its own count and what it takes out of the account: open rows at
their usual amount, settled ones at what they cost, or at their usual amount when marked as paid by hand, income and **Uncertain** open
rows left out. The open groups add up to the headline. Only groups that hold a
row are shown. A group longer than 50 rows is shown 50 at a time; its count and
amount still cover all of it.

## The headline

**What is still to pay in the displayed calendar month**, counting every
expense row except **Uncertain** ones. A past month leads with what was paid
instead, payments marked as paid by hand included.

### Three windows, three pages

This is the figure most likely to be read as disagreeing with another, so
all three are stated together:

| Where                               | Window                                                    |
| ----------------------------------- | --------------------------------------------------------- |
| This page's headline                | The displayed calendar month                              |
| The dashboard's Upcoming bills card | A rolling 30 days from today, or 7 or 90 if you choose so |
| The cash-flow forecast              | To the end of the month                                   |

They answer different questions and are not expected to agree. On the
seeded instance two of them read −€993.99, which is a coincidence of when
the bills fall, not a rule.

## The row menu

| Action                        | Scope                                      |
| ----------------------------- | ------------------------------------------ |
| Mark as paid                  | This occurrence                            |
| Ignore this occurrence        | This occurrence; the flow remains          |
| View linked transactions      | Opens what the row is built on             |
| Stop detecting this flow      | A detected flow, permanently               |
| Delete this recurring payment | A declared payment; no transaction changes |

A declared payment with no linked transaction offers only **Delete**.

A row marked as paid by hand offers **Mark unpaid**, and an ignored one offers **Restore**. A row
that a transaction settled has no action.

When two payments have the same label, marking or ignoring one leaves the other as it is.
If the transactions of the one you marked are deleted, its mark goes to the closest payment left with
that label.
**Stop detecting this flow** applies to every payment with that label.

## Declared recurring payments

| Item          | Rule                                                                                                                                                                                                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields        | **Label** (1 to 120 characters), **Amount** (above 0), **Type**, **Cadence**, **Next date**                                                                                                                                                                                                                       |
| Type          | **Expense** or **Income**                                                                                                                                                                                                                                                                                         |
| Cadence       | **Monthly**, **Weekly**, **Biweekly**, **Quarterly**, **Yearly**                                                                                                                                                                                                                                                  |
| Limit         | 100 per member                                                                                                                                                                                                                                                                                                    |
| Next date     | At most 10 years after today                                                                                                                                                                                                                                                                                      |
| Duplicate     | Refused when the label (ignoring case and accents), amount, currency, type, cadence and next date all match a payment you already declared                                                                                                                                                                        |
| Transactions  | None is created. An imported payment is linked to a due date instead                                                                                                                                                                                                                                              |
| Link window   | Either side of the due date: 2 days weekly, 3 days biweekly, 5 days otherwise                                                                                                                                                                                                                                     |
| Link rule     | Same direction, then the label contains your label's words (3 characters or more), or failing that the amount is within 7.5% of yours. An amount match skips a payment that belongs to another detected flow or names another declared payment. When two declared labels match one payment, the longer label wins |
| Overdue       | Only the latest missed date, and never a date before the day you declared it                                                                                                                                                                                                                                      |
| Detected twin | A detected flow that is the same money is replaced by the declared one                                                                                                                                                                                                                                            |

## Yearly expenses

Shown on the current month only.

| Item           | Rule                                                                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| History needed | 13 months                                                                                                                                          |
| Suggested when | Every payment under the same name is an expense, one year from the one before (5 days either side), and its amount moved by 15% at most            |
| Read           | The last 37 months, at most the 20,000 newest transactions. Transfers are left out                                                                 |
| Not suggested  | A payment already declared, a flow whose detection is turned off, a name that also covers other payments, a payment whose expected date has passed |
| Kept           | Becomes a declared yearly payment with the latest amount and date. Confirmed twice, it is stored once                                              |
| Unticked       | Detection is turned off for it, until **Restore**                                                                                                  |
| Monthly amount | The total of your declared yearly expenses divided by 12, rounded up to the cent                                                                   |

## Month navigation

Arrows move one month at a time and the month is carried in the address bar
as `?month=YYYY-MM`, so a month can be linked to directly. The current month
carries a badge.

## Why a payment is not listed

A detected flow needs **at least three occurrences** to be confirmed, the same
threshold the reports page states above its Detected flows table. Below
that it is either absent or uncertain, and an uncertain flow is shown but
not counted.

## Related

- [Reports](./reports.md), whose Detected flows table lists the same flows
  with their cadence and confidence.
- [The dashboard](./dashboard.md), whose card is the rolling view of
  this page.
