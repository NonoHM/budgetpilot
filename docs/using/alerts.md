# Alerts

BudgetPilot can tell you when something needs a look: a bank access about to
end, a low balance, a budget nearly used up. Alerts stay inside the app,
unless you turn on [notifications](#get-notifications) or
[emails](#get-alerts-by-email).

## See what is new

The bell shows how many alerts you have not seen, up to **9+**. On a computer
it is at the bottom of the left column; on a phone, at the top beside your
initials.

Open it to see every current alert. Opening the page counts as seeing them, so
the number goes away, and a dot marks the ones that were new. Select an alert
to go to the screen where you can act on it.

![The Alerts page: one line per alert, with what happened and a dot on the new ones](../screenshots/alerts/list-desktop.png)

An alert goes away by itself once its cause does: a renewed bank access, a
balance back above your amount, a budget you raised.

## Choose your alerts

1. On the **Alerts** page, select **Choose alerts**. You can also open it from
   **Settings** > **Preferences** > **Alerts**.
2. Turn on the alerts you want.
3. For **Large expense**, **Low balance** and **Unusual spending**, check the
   amount proposed and change it if it does not suit you.

Each change is saved as you make it.

![The choice of alerts: a switch for each, the increase and the amount for unusual spending, and the notifications under them](../screenshots/alerts/choose-desktop.png)

| Alert              | On at first | When it shows                                                               |
| ------------------ | ----------- | --------------------------------------------------------------------------- |
| Bank access ending | Yes         | 7 days before the access to your bank ends, then once it has ended          |
| Weekly summary     | Yes         | From Monday, the expenses and income of the week before                     |
| Budget limit       | No          | From 80% of a budget, then again past it                                    |
| Large expense      | No          | An expense of the last 30 days at your amount or above                      |
| Low balance        | No          | A checking account of **Net worth** below your amount, once a month at most |
| Unusual spending   | Yes         | A category at least 30% above its usual month, with at least 20.00 spent    |

**Deletions asked for by** a token has no switch: it shows as soon as a
[script asks to delete something](./api-access.md#delete-something), until you keep it or it is deleted.

**Large expense** and **Low balance** need an amount. BudgetPilot proposes one from your last three
months: twice your usual largest expense of a month, and your lowest balance.

**Unusual spending** is a line of **To do** on the dashboard, not an alert: it is never counted by the
bell or sent. Choose an increase of 20%, 30%, 50% or 100%, and the least a category must have cost.
See [how it compares](../reference/dashboard.md#to-do).

**Bank access ending** is listed only where
[bank sync](../bank-sync.md) is on.

## Get notifications

Your browser can show new alerts, even with BudgetPilot closed. There is nothing
to install.

1. On the phone or computer that should show them, open **Settings** >
   **Preferences** > **Alerts**.
2. Beside **On this device**, select **Turn on**, then allow notifications when
   the browser asks.

A test arrives at once. New alerts then come within the hour, in one message. An
alert you have already seen in the app is not sent.

**On an iPhone or iPad**, add BudgetPilot to the Home Screen first: in Safari,
select **Share**, then **Add to Home Screen**. Open it from there and follow the
steps above.

**More than one device.** Do the same on each, up to 10. The list shows them all,
and any one can be removed from any of them.

**When it stops.** Logging out stops the notifications of that browser. So do
**Log out other sessions**, a password change and a two-factor change, for the browsers they log out.
A browser that keeps refusing messages for three days is forgotten: turn it on
again there.

**What is shown.** Only how many alerts are new, such as « 2 new alerts ». Turn
on **Alert details** to add the kind of each alert and the name of the account,
category, bank or access token. BudgetPilot adds no amount either way, but a name you gave with
a figure in it is sent as you wrote it. The message passes through the service of
your browser's maker (Google, Mozilla, Apple or Microsoft), which cannot read it.

### If there is no button, or nothing arrives

| What you see                      | What to do                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Needs an HTTPS address**        | Browsers allow notifications only over HTTPS. Whoever runs BudgetPilot can [set it up](../reverse-proxy.md)                           |
| **Notifications are blocked**     | Allow them for this site in the browser's settings, then come back to the page                                                        |
| **Not available in this browser** | Use another browser, or [another app](#use-another-app)                                                                               |
| The browser refused               | Check its notification settings. In Brave, turn on **Use Google services for push messaging** in its privacy settings, then try again |
| The test never shows              | Allow notifications for the browser in the settings of the phone or computer, and check that it is not silent                         |

## Get alerts by email

Your alerts can also come by email, once whoever runs BudgetPilot has
[set up a mail server](../configuration.md#mail). Without one, the choice is not
shown.

1. Open **Settings** > **Preferences** > **Alerts**.
2. Beside **By email**, select **Turn on**. A code goes to the address of your
   account.
3. Enter the 6 digits of the message under **Code received**, and select
   **Confirm**.

![The code step: the address it was sent to, the field for the 6 digits, and the Confirm button](../screenshots/alerts/mail-code-desktop.png)

New alerts then come within the hour, in one message.

**No code?** Look in the spam folder, then select **Send another code**. A code
works for 10 minutes and 5 tries, and only the last one sent counts. You can ask
for 10 a day.

**Another address.** Select **Another address** under the code, or **Change
address** later. Enter your password, with your two-factor code if you use one,
then the code sent to the new address. Until you confirm it, alerts keep going
to the old one.

**What is sent** is what a browser would show. **Alert details** is one choice for
all of them, and turns off when you add or change an address: turn it on again if
this mailbox may show names. The mail services an email goes through can read it.

**Turn it off** with the switch, which erases the address.

**After a password change or reset, or a two-factor change**, an address that is not your account's is
erased. Your account's own address stays.

**If emails stop.** The same screen says if the last one failed. BudgetPilot tries
again every hour, unless the message may already be in your mailbox. After 72
refusals of your address in a row it stops, and **Send a test** starts it again.

## Use another app

Alerts can also go to ntfy, Gotify or Apprise, instead of the browser or beside
it. The free [ntfy](https://ntfy.sh) app, for Android and iPhone, needs no
account.

1. Install **ntfy** on your phone.
2. In BudgetPilot, open **Settings** > **Preferences** > **Alerts** and select
   **Set up** beside **Through another app**.
3. Copy the topic shown, and subscribe to it in the ntfy app.
4. Select **Send a test**. If a window asks for your password, enter it, with
   your two-factor code if you use one, and select **Send a test** again. The test turns alerts on, and arrives on your phone. If nothing
   arrives, compare the topic with the one in ntfy.
5. Select **Done**. The topic is not shown again after that.

![The setup of another app: the topic to copy, and the button that sends a test](../screenshots/alerts/ntfy-desktop.png)

**What is sent** is what a browser would show. **Alert details** is one choice for
all of them, and here it adds a link to the app.

**With both in use**, a new alert goes to each at the same time. It counts as sent
once one of them has taken it, and is not repeated for the others.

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
[alerts sent through another app](../configuration.md#alerts-sent-through-another-app).

The administrator can close a service. The screen then says so. If it opens again,
your next new alerts are sent, with nothing to set up.

**Turn it off** with the switch. The address is erased, and the next setup
proposes a new topic. A new password or a two-factor change erases it too: set it up again
after one.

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
have seen is not, so one can show as new again after a restore. Where your alerts are
sent, a browser, an email address or a service, is not in the export either; a restore leaves it
as it is.
