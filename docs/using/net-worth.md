# Net worth

What you own and what you owe, tracked over time. This is the part of the
app that is not about a month: it answers "am I better off than I was", not
"what did I spend".

![The net worth page: a total of €10,250.00 above a rising curve, a savings goal, and one card per account](../screenshots/net-worth/overview-desktop.png)

Balances here are **entered by hand**, not read from your transactions. You
update them when you like, and each update is kept, which is what builds the
curve.

The **Net worth** total is in your base currency. An account in another
currency counts at today's exchange rate, and each point of the curve at the
rate of its own date. An account with no rate is left out, and a line under
the total says so. See [read a converted total](./currencies.md#read-a-converted-total).

## Add an account

1. Select **New account**, or **Add my first account** if you have none yet.
2. Enter an **Account name**, choose a **Type** and a **Currency**, and enter
   the **Balance**.
3. Select **Save**.

![The New account dialog, with a name, a type, a currency, a balance, a value-as-of date and a "Connected to my transactions" switch](../screenshots/net-worth/new-account-desktop.png)

Six types are available: **Checking account**, **Savings**, **Investment**,
**Real estate**, **Other** and **Debt**.

Three fields are worth explaining:

- **Currency** is the currency the account holds. You choose it when you
  create the account, and it does not change afterwards. Each account card
  shows its balance in that currency.
- **Value as of** dates the balance. Leave it empty and it means today. Fill
  it in to record a balance from the past, which is how you give the curve
  some history on the first day.
- **Connected to my transactions** links the account to transactions you
  enter by hand. It is offered for a checking, savings or investment account and
  for a debt.

## Update a balance

1. On the account's card, open the menu and select **Edit**.
2. Enter the new **Balance**. On a debt, the field is **Left to repay**.
3. Optional: to record a balance from the past, enter its day in **Value as of**.
4. Select **Update**.

![The Edit account window, with the balance and the Value as of date](../screenshots/net-worth/update-balance-desktop.png)

Each change with a new date is kept as a point in the history, so the curve is
a record of what you entered rather than a single current figure.

This is also why the **Value as of** field matters: entering three past
balances gives you a curve immediately, instead of waiting three months for
one.

Filling in a past balance only adds to the history. It never changes the
total at the top of the page, which always shows your most recent balance.
So you can enter old balances in any order you like.

## Track what an investment account holds

Instead of one balance, an **Investment** account can hold a list of positions:
shares, funds, or anything else with a quantity and a price. The app works out
the balance from them.

1. On the account's card, select **Track positions**.
2. Select **Add**.
3. Enter a **Name**, the **Quantity** and the **Price** of one unit. Your bank or
   broker shows both.
4. To see your gain, open **Cash and price paid**, then enter the **Total price paid** for
   the whole quantity. You can add it later.
5. Check the cash left, shown beside **Cash and price paid**, then select **Save**.

A new position comes out of the balance you already had, so the account keeps the
same value. What is left is in **Cash and other**: the money not invested yet, and
the positions you haven't added.

![The page of an investment account: a value of €9,200.00 with a gain of €1,132.10, two positions with their quantity, price and gain, and the cash](../screenshots/net-worth/positions-desktop.png)

Unless [the app reads it](#let-the-app-read-a-price), you enter each new price:

1. On the card, select **Positions**.
2. Select **Update**.
3. Enter the prices that changed, and the cash if it changed too.
4. Select **Save**.

The balance follows, and the curve gets a new point. The date next to **Update** is
the day of the oldest price.

With a total price paid, the position, the account and its card show the gain or
the loss at the last prices. It leaves out past sales and dividends.

When only the cash changed, edit the **Cash and other** line. To record what the
account was worth on a past day, select **Edit** in the menu of its card, then **Add a
past balance**.

After you buy or sell, edit the position to change its quantity. Correct the price
paid and the cash under **Cash and price paid**. When you delete a position, its value goes to
the cash.

To go back to a single balance, delete every position.

### Let the app read a price

If your administrator turned on
[a source of prices](../configuration.md#prices-of-investments), the app can read the
price of a listed share or fund every day, and that of a cryptocurrency twice a day.

1. In the position's window, select **Automatic price**.
2. In **Code or ISIN**, enter the code your bank or broker shows, such as
   `FR0010315770`, then select **Find**.
3. If several securities come up, select yours. The same fund can be listed in several
   places, each with its own currency.
4. Check the price and enter the quantity if it's missing, then select **Save**.

A new position with no name takes the one of the security. **Back** returns to the window
without a price.

For a cryptocurrency, select **Crypto** if the window asks, then enter its symbol, such as
`BTC`, or its name in one word. Several coins can share a symbol: check the name.

![The Automatic price window after a search for BTC: two coins with the same symbol, each with its name and code](../screenshots/net-worth/automatic-price-desktop.png)

Only what you enter there is sent to the source, never the quantity, an amount or the
position's name. To enter the price yourself again, edit the position and select **Type it**.

When a new price can't be used, the position says so and keeps the last one. Edit it to
see why. **Price to check** often means that the share was split: correct the quantity,
then select **Take the new price**.

### Enter a price in another currency

A share listed in New York has its price in dollars, even in an account in euros.

1. In the position's window, select **Price in another currency**.
2. Pick the **Currency of the price**. Today's rate appears below it.
3. Enter the price in that currency, then select **Save**.

The app converts the price into the account's currency at the rate of the day you
enter it. That value stays the same until you enter another price. To convert the
same price again, edit the position and select **Apply today's rate**. The **Total
price paid** stays in the account's currency.

When the currency has no rate, select **Type a rate** and
[enter it](./currencies.md#check-or-type-a-rate). Some London shares have their
price in pence: divide it by 100 and pick **GBP**.

## Track a loan

A debt can go down by itself, one payment after the other, instead of waiting for
you to enter what is left.

1. On the card of the debt, select **Track repayment**. For a new debt, open
   **Repayment** in the **New account** dialog.
2. Enter the **Monthly payment without insurance**. When a loan payment is found
   in your transactions, select **Use** to fill it in, then take the insurance off
   if it is included.
3. Choose what you know: the **End date** or the **Rate**. Enter it, and the app
   works out the other. With the rate, also enter the date of the **Next payment**.
4. Compare the result with your contract, then select **Update**, or **Save** for a
   new debt.

![The New account dialog for a debt: €920 a month until December 2044 gives a rate of 3.44% and €50,717.98 of interest to come](../screenshots/net-worth/loan-form-desktop.png)

The card then shows the month of the last payment. To see what each payment
repays, and how much goes to interest, select **Schedule**.

![The schedule of a home loan: €148,000.00 left to repay, the next payment split into principal and interest, then one line per year](../screenshots/net-worth/loan-schedule-desktop.png)

The amount left is worked out, not read from your bank. After an early repayment
or a new rate, edit the account and enter what your bank says is left: the
schedule starts again from there, and the past of the curve stays as it was.

To stop tracking a loan, edit it and clear the monthly payment. The amount left on
that day stays, and no longer changes by itself.

## Pay off a card or an overdraft

A card, a credit line or an overdraft has no last payment set by the bank. Choose
an amount per month or an end date, and the app works out the other one, with the
interest left to pay.

1. On the card of the debt, or of a checking account below zero, select **Track
   repayment**. For a new debt, open **Repayment** in the **New account** dialog.
2. For a debt, check **Type of debt**: it follows the name of the account. For
   anything but a loan, select **Card, credit line**.
3. Choose what you set: the **Monthly amount** or the **End date**. Enter it.
4. Enter the **Rate**. It is on your statement or your contract.
5. Select **Update**, or **Save** for a new debt.

![The New account dialog for a card: €140 a month at 17.9% ends in 20 months, with the interest to come](../screenshots/net-worth/plan-form-desktop.png)

The app does not lower this balance by itself. After each payment, or once a
month, select **Repayment plan** on the card, then **Enter the balance**. The app
compares it with the plan and says whether you are on track, early or late. An
account linked to your bank is compared at each sync.

![A repayment plan that is late: the balance planned, the balance entered, and the amount per month that still ends on time](../screenshots/net-worth/plan-late-desktop.png)

When the plan is late, the page gives the amount per month that still ends on
time. To use it, select **Adjust**, then **Update**.

To stop, edit the account and clear the monthly amount.

## Check a statement

An account linked to one of your imported accounts shows **Check a statement**
on its card. To see whether the transactions you imported add up to the balance
on your bank statement, select it. If several imported accounts are linked, the
card lists them by name: select the one to check.

For more information, see [check a statement against your
transactions](./account.md#check-a-statement-against-your-transactions).

## Remove an account

Open the menu at the top right of the account's card and select **Delete**.
Deleting an account does two things.

Its past stays on the curve. The months it was open still show what you were
worth at the time, which is what you want: closing an account today did not
make you poorer last year.

From the day you delete it, it stops counting. Your total drops by whatever
that account held, and the curve shows the step on that date.

## The two views

The two buttons beside the total switch between them.

**Curve view** shows the total over time. The line above the curve says how
much it changed since the first point shown. Hover over the curve, tap it or
drag a finger along it to read one point: the total at the top shows that
point's value and date. Once there is enough history, **1M**, **3M**, **6M**,
**1Y** and **All** under the curve choose how far back it goes.

**Breakdown view** shows what the total is made of, by account type.

![Asset breakdown: a donut totalling €10,250.00 over two types, Checking account 43% and Savings 57%, with a Negative balances line below reading €0.00](../screenshots/net-worth/breakdown-desktop.png)

The **Negative balances** line underneath is there so a debt is not
double-counted in your head: accounts in the red are **already deducted**
from the net worth figure at the top.

## Savings goals

The **Savings goals** section sits between the chart and the accounts. Select
**New goal** to create one; on a phone, select the round **+** button.

![The New savings goal dialog: a goal name, a target amount, a Manual or Linked-to-an-account choice, an optional already-saved amount, and an add-a-deadline link](../screenshots/net-worth/new-goal-desktop.png)

Tracking is either **Manual** or **Linked to an account**, and a deadline is
optional. See [savings goals](./savings-goals.md) for how to choose.

## On a phone

![The net worth page on a phone: the total above its curve, then the savings goals](../screenshots/net-worth/overview-mobile.png)

---

For the account types, what the curve is built from and how the forecast
uses these balances, see the
[net worth reference](../reference/net-worth.md).
