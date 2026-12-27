# Alerts

BudgetPilot can tell you when something needs a look: a bank access about to
end, a low balance, a budget nearly used up. Alerts stay inside the app.
Nothing is sent anywhere.

## See what is new

The bell shows how many alerts you have not seen, up to **9+**. On a computer
it is at the bottom of the left column; on a phone, at the top beside your
initials.

Open it to see every current alert. Opening the page counts as seeing them, so
the number goes away, and a dot marks the ones that were new. Select an alert
to go to the screen where you can act on it.

An alert goes away by itself once its cause does: a renewed bank access, a
balance back above your amount, a budget you raised.

## Choose your alerts

Select **Choose alerts** on that page, or **Alerts** on the **Preferences** tab
of Settings. Each change is saved as you make it.

| Alert              | On at first | When it shows                                                               |
| ------------------ | ----------- | --------------------------------------------------------------------------- |
| Bank access ending | Yes         | 7 days before the access to your bank ends, then once it has ended          |
| Weekly summary     | Yes         | From Monday, the expenses and income of the week before                     |
| Budget limit       | No          | From 80% of a budget, then again past it                                    |
| Large expense      | No          | An expense of the last 30 days at your amount or above                      |
| Low balance        | No          | A checking account of **Net worth** below your amount, once a month at most |

The last two need an amount. BudgetPilot proposes one from your last three
months: twice your usual largest expense of a month, and your lowest balance.
Change it if it does not suit you.

**Bank access ending** is listed only where
[bank sync](../bank-sync.md) is on.

## What is left out

- **Transfers, investments and statement adjustments** are never a large expense. For a split
  transaction, only the parts that are expenses count.
- **Another currency** is compared at the rate of the day. With no
  [rate](./currencies.md), the transaction or the account raises no alert.
- **A budget saved in an earlier base currency** raises no alert.
- **Days start and end at midnight UTC**, as everywhere else in the app.
- **The 20 most recent** large expenses are shown.

Your choices are part of the [export](./backup-restore.md). Which alerts you
have seen is not, so one can show as new again after a restore.
