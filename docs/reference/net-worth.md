# Net worth: types, history and what reads it

Account types, how the history is kept, and what reads it. For the steps, see
[net worth](../using/net-worth.md).

## Account types

**Checking account**, **Savings**, **Investment**, **Real estate**,
**Other**, **Debt**.

Two things in the app read the type: the [cash-flow
forecast](#what-the-cash-flow-forecast-takes-from-here), and
[positions](#positions), which only an investment account can hold.

## Balances and history

Balances are **entered by hand**, read from the bank for an account linked to
a bank connection, or worked out from [positions](#positions). They are never derived from your transactions. Between two
balances, only a debt [tracked as a loan](#loans) changes. A [repayment plan](#repayment-plans)
never changes one.

Each account carries a **Value as of** date. Left empty it means today.
Every balance saved against a new date is kept, and the curve is drawn
through those points, so history is a record of what you entered rather than
a reconstruction.

Three rules decide what any point on the curve is worth.

| Rule               | What it means                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| Newest wins        | An account's current balance is its newest saved balance, not the last one typed                  |
| Gaps carry forward | Between two saved balances, an account keeps the earlier one, less the payments of a tracked loan |
| Deletion is an end | A deleted account counts up to the day it was deleted, and not after                              |

Together they mean a backdated balance adds a point to the past and leaves
today's total alone, and that the right-hand end of the curve always matches
the total at the top of the page.

## Positions

An **Investment** account can hold positions. Its balance is then the sum of their
values and of **Cash and other**.

| Field                     | Accepts                                                          |
| ------------------------- | ---------------------------------------------------------------- |
| **Name**                  | 1 to 120 characters, once per account                            |
| **Quantity**              | More than zero, up to 18 decimals                                |
| **Price**                 | Zero or more, for one unit, up to 18 decimals                    |
| **Currency of the price** | Optional. The account's currency, unless you pick another        |
| **Total price paid**      | Optional. Zero or more, in the account's currency                |
| **Cash and other**        | Any amount, below zero included, such as a purchase not paid yet |

An account holds 500 positions at most. The value of a position is its quantity
times its price, rounded to the smallest unit of the currency.

| Action                      | Effect on the balance                                                            |
| --------------------------- | -------------------------------------------------------------------------------- |
| Add a position              | None while the cash covers it. Past that, the balance goes up                    |
| Change a quantity or price  | The balance is the new sum. The cash stays as it is unless you change it         |
| Delete a position           | None. Its value goes to the cash                                                 |
| Enter a balance of the past | A point on the curve, for a day before the latest balance. Today's balance stays |
| Delete the last position    | None. The account has a single balance again                                     |

Each price keeps the day it was entered. Saving a price that did not change keeps
its day too.

With an automatic price, the day is the one the source gives, which can be the last day
of trading. The app reads each price once a day, counted in UTC, and that of a cryptocurrency twice, at the source the administrator
[picked](../configuration.md#prices-of-investments). It changes the value of the
position and the balance, never the cash, and the curve gets a new point. It
keeps the last price, and the position shows why, in these cases:

| Shown                | Why                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **Code not found**   | The source has no price for the code                                                                                                       |
| **Currency changed** | The source gives the price in another currency than before                                                                                 |
| **Price to check**   | The price rose by half or fell by a third, or more, since the last one, as after a split; for a cryptocurrency, five times higher or lower |
| **No exchange rate** | The price is in another currency, and no rate is in force                                                                                  |

A price in another currency is converted into the account's currency once, at the
[rate](./currencies.md) in force on the day it is entered, and rounded to 18
decimals. The position keeps both. A later rate changes neither the balance nor the
gain, until another price or **Apply today's rate** is saved. Without a rate for its currency, the price is
refused. The gain includes the change in the exchange rate, because the total price
paid is in the account's currency.

**Gain** is the value of a position less its **Total price paid**, also shown as a
percentage of that price. The percentage is left out when the price paid is zero.
The gain of the account adds the positions with a price paid. When some have
none, the account shows how many it counts, such as **On 2 of 3 positions**.
Cash, past sales and dividends are not in it. Purchase fees count only when the
price paid includes them. The gain changes no balance or total.

An account that holds positions stays an investment account, and a bank connection
can't update its balance. An account whose balance comes from a bank can't hold
positions.

**Difference with the balance** appears when the balance is not the sum of the
positions and the cash, for example after an earlier version of the app changed it.
The next change of a position, a price or the cash corrects it.

## Loans

A **Debt** whose balance no bank states can hold how it is repaid.

| Field                                 | What it accepts                                                         |
| ------------------------------------- | ----------------------------------------------------------------------- |
| **Monthly payment without insurance** | An amount above zero. Empty: the debt is not tracked                    |
| **Last payment**                      | A date after the balance. The rate is worked out from it                |
| **Interest rate (%)**                 | The yearly nominal rate, 0 to 100, with four decimals at most           |
| **Next payment**                      | A date. It gives the day of the month, or a first payment still to come |

How the amounts are worked out:

- Each month, the interest is a twelfth of the yearly rate on what is left,
  rounded to the nearest cent. The rest of the payment lowers the debt. The last
  payment is only what remains.
- A payment counts from its due date, on the total, the curve and the API. One due
  on the day a balance was entered is already part of that balance.
- A payment due on a day the month does not have falls on the last day of that
  month.
- From an end date, the app keeps the highest rate that ends the loan in that
  month. Rounded payments can make it differ slightly from the rate of the
  contract.
- The payment and the rate belong to the balance they start from. A later balance
  goes on with them, and changes nothing before it.
- A corrected payment or rate applies from the balance last entered. Another
  **Next payment** applies from today: the payments already made keep their dates.
- A balance entered for a past day keeps the repayment of its time. The repayment
  itself is changed with the balance of the day.
- A loan is at most 600 payments long. A payment that never repays the debt is
  refused.

Not taken into account: a variable rate, insurance, fees, and early repayments.
After one of these, enter the balance the bank states.

A debt linked to a bank connection shows the balance of the bank. Linking a
tracked loan stops the tracking and keeps the amount left on that day. Clearing
the payment does the same.

## Repayment plans

A **Debt**, or a **Checking account** below zero, can follow a plan instead of a
loan's schedule: an amount per month until nothing is owed.

| Field              | What it accepts                                                               |
| ------------------ | ----------------------------------------------------------------------------- |
| **Monthly amount** | An amount above zero. Empty: no plan                                          |
| **End date**       | Next month at the earliest. The lowest amount that ends by then is worked out |
| **Rate (%)**       | The yearly nominal rate, 0 to 100, with four decimals at most                 |

How the amounts are worked out:

- The first payment counts in the month after the plan is made. Each month, the
  interest is a twelfth of the yearly rate on what is left, rounded to the nearest
  cent.
- The amounts assume no new purchase and no fee.
- An amount that never repays the debt, or takes more than 600 months, is refused.

How the plan is followed:

- A plan never changes a balance. Each new balance, entered or read from the bank,
  is compared with it.
- **On track**, **early** and **late** are counted in whole months between the end
  planned and the end from the latest balance. A gap of less than half a payment
  is not reported.
- The payment of a month is expected once that month is over.
- When a whole calendar month passes without a new balance, the plan shows
  **Balance to update** instead of an end. **Enter the balance** opens on today's
  date, so the same balance as before counts as a new one.
- For a checking account, the amount owed is the lowest balance of the last 31
  days, so pay coming in does not hide the overdraft.
- For a debt, the amount owed is the balance without its sign, because banks write
  it either way. An overpaid card reads as money owed until it is back to zero.
- Another amount or rate starts a new plan from the balance of the day. A balance
  entered for a past day never changes the day a plan starts. A debt repaid and
  then owed again starts a new count.

Not taken into account: a variable rate, the minimum payment asked by the bank,
fees and new purchases.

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
- [Reports](./reports.md), whose longer projection uses the same
  anchor.
