# Alerts

BudgetPilot can tell you when something needs a look: a bank access about to
end, a low balance, a budget nearly used up. Alerts stay inside the app,
unless you have them [sent to your phone](#get-alerts-on-your-phone).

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

## Get alerts on your phone

Off until you turn it on. The free [ntfy](https://ntfy.sh) app, for Android and
iPhone, is the shortest way: it needs no account.

1. Install **ntfy** on your phone.
2. In BudgetPilot, open **Settings** > **Preferences** > **Alerts** and select
   **Set up** beside **On a phone**.
3. Copy the topic shown, and subscribe to it in the ntfy app.
4. Select **Send a test**. The test turns alerts on, and arrives on your phone.
   If nothing arrives, compare the topic with the one in ntfy, then select
   **Done**. The topic is not shown again after that.

New alerts then reach your phone within the hour, in one message. An alert you
have already seen in the app is not sent.

**What is sent.** Only how many alerts are new, such as « 2 new alerts ». Turn
on **Alert details** to add the kind of each alert, the name of the account,
category or bank, and a link to the app. BudgetPilot adds no amount either way,
but a name you gave with a figure in it is sent as you wrote it.

**Keep the topic to yourself.** Anyone who knows it can read the messages, and
so can the server they go through. If it got out, select **Change address**.

**Another service.** In the setup, or after **Change address**, select **Another
address** and paste one of these:

| Service     | Address                                    |
| ----------- | ------------------------------------------ |
| ntfy        | `https://ntfy.sh/your-topic`               |
| Gotify      | `https://your-server/message?token=A1b2C3` |
| Apprise API | `https://your-server/notify/your-key`      |

Any server but `ntfy.sh` has to be allowed first by whoever runs BudgetPilot:
[alerts sent to a phone](../configuration.md#alerts-sent-to-a-phone).

The administrator can close a service. The screen then says so, and your alerts
resume by themselves if it opens again.

**Turn it off** with the switch. The address is erased, and the next setup
proposes a new topic.

**If messages stop.** The same screen says if the last one failed. BudgetPilot
tries again every hour and stops after 72 failures in a row. **Send a test**
starts it again. An Apprise key that reaches several services can repeat an alert
while one of them fails, because the server only says that something did.

## What is left out

- **Transfers, investments and statement adjustments** are never a large expense. For a split
  transaction, only the parts that are expenses count.
- **Another currency** is compared at the rate of the day. With no
  [rate](./currencies.md), the transaction or the account raises no alert.
- **A budget saved in an earlier base currency** raises no alert.
- **Days start and end at midnight UTC**, as everywhere else in the app.
- **The 20 most recent** large expenses are shown.

Your choices are part of the [export](./backup-restore.md). Which alerts you
have seen is not, so one can show as new again after a restore. The address your
alerts are sent to is not in the export either; a restore leaves the one in use
as it is.
