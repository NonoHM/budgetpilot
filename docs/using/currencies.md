# Currencies and exchange rates

For anyone who holds money in more than one currency. If every account you
have is in euros, you can skip this page: nothing here asks anything of you.

## How it works in one paragraph

Each account has **one currency**, and its transactions stay in it. Your
totals (dashboard, budgets, reports, net worth) are all in **one base
currency** that you choose. To get there, each amount in another currency is
converted **at the rate of its own date**. The rates come from the European
Central Bank by default, and you can type your own.

## Choose your base currency

1. Open **Settings** from the round account button: at the bottom of the left
   column on a computer, at the top right on a phone.
2. Stay on the **Preferences** tab.
3. Under **Language and currency**, pick your **Base currency**.

![The Preferences tab of Settings: the Language and currency card with an Interface language selector, a Base currency selector reading EUR, and an Exchange rates link](../screenshots/currencies/base-currency-desktop.png)

Every total on every page follows it at once. Nothing you stored is changed:
the base currency only decides which currency your totals are shown in.

Pick the currency you think in, usually the one you are paid in. A budget, a
savings goal or a net worth account you create later starts in that currency.

## Hold an account in another currency

**From a statement.** Import a statement in another currency and BudgetPilot
asks which account it goes into, listing only accounts in that currency. If you
have none, **Create an account in** that currency (for example **Create an
account in USD**) makes one already set to it.
See [importing a statement](./imports.md#which-account-is-this-statement-from).

**By hand, on the net worth page.** The **New account** dialog has a
**Currency** field. Pick the account's own currency there, and type its
**Balance** in that currency.

![The New account dialog on the net worth page, filled for an investment account held in USD](../screenshots/currencies/new-account-currency-desktop.png)

## Read a converted total

Under a figure that includes converted amounts, a short line says so, for
example: _≈ 3 items in USD are converted at the rate of their date._

When an amount has **no rate for its date**, it is left out rather than
guessed, and the line says that too: _1 item in USD is not in these totals._
An amount is never added as if one dollar were one euro.

To bring a left-out amount back, give its currency a rate (next section).

## Check or type a rate

Open **Settings**, then **Exchange rates** under **Language and currency**.

![The Exchange rates screen: a back link to Settings, a Rates in force today list with one line per currency and its source, a Type a rate form with Currency, From and 1 EUR = fields, and a list of rates you typed](../screenshots/currencies/exchange-rates-desktop.png)

**Rates in force today** lists each currency you use, its rate against the euro,
and where it comes from: the **European Central Bank** and its date, or **Your
rate** and the date you gave it.

To type a rate:

1. Under **Type a rate**, pick the **Currency**.
2. In **From**, enter the first day the rate applies. The screen suggests the
   oldest item still waiting for a rate.
3. In **1 EUR =**, enter how much of that currency one euro buys, with a dot,
   or a comma if the app is in French, such as `1.0832`.
4. Press **Save**.

Your rate applies from its date until a newer European Central Bank rate
exists. **Other rates you typed** lists the last three. When there are more,
**See all** opens the full list, latest date first, where you can show one
currency at a time.

The trash icon beside a rate you typed deletes it. The amounts it converted then
use the next most recent rate, or are left out if there is none. To bring it back right away, select **Undo** in the
message that appears.

When a currency has no usable bank rate, its line tells you why and asks you to
type one. That happens when the European Central Bank does not publish that
currency, when its latest rate is more than a week old, or when whoever runs
your instance has turned the automatic rates off.

### On a phone

![The Exchange rates screen on a phone: the rates in force, then the Type a rate form with its fields stacked](../screenshots/currencies/exchange-rates-mobile.png)

## Link a transfer between two currencies

Moving money from your euro account to your dollar account shows up as two
transactions in two currencies. The **Transactions** screen proposes to link
them, as it does for any transfer between your accounts, and shows the implied
rate, such as _1 EUR = 1.0832 USD_. Press **Link** and both are left out of
income and expenses. See
[linking a transfer between your accounts](./transactions.md#linking-a-transfer-between-your-accounts).

## What does not convert

- **A budget** is a limit in your base currency. If you change the base
  currency, budgets set in the old one are listed apart on the **Budgets**
  page, under **In another currency**, and out of its totals. **Edit** one to
  set its limit in the new base currency. Switching the base back brings the
  others back as they were.
- **An import** never converts. A statement goes into an account in its own
  currency, and a line in another currency is refused with a message that
  names the currency.
- **Bank sync** works the same way: a synced line in a currency the account does
  not hold is not imported, and the sync summary names it.

---

For the exact lookup rule, the limits and the list of currencies, see the
[currencies reference](../reference/currencies.md). Whoever runs your instance
controls the automatic rates in
[configuration](../configuration.md#exchange-rates).
