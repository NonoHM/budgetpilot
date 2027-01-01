# Your account and settings

For every member. This page covers the **Settings** screen: everything about
your account rather than about your money.

Open it from the round account button, at the bottom of the left column on a
computer and at the top right on a phone, then choose **Settings**.

![The Settings page on its Preferences tab: the Language and currency card and the Appearance card](../screenshots/account/overview-desktop.png)

## What is on it

Settings has three tabs.

| Tab                      | Sections                                                                                                                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Preferences**          | **Language and currency** (with [Exchange rates](./currencies.md)), **Appearance**                                                                                                                                                    |
| **Account and security** | **Account** (your name, email, role and date of birth), **Security status**, **Security** (password), [**Two-factor authentication**](./two-factor.md), **Sessions**, [**API access**](./api-access.md), **Danger zone**              |
| **Data**                 | [**Export**](./transactions.md#export), [**Backup and restore**](./backup-restore.md), [**Tags**](./tags.md), [**PDF style**](./transactions.md#changing-how-it-looks), **Accounts**, **Remembered columns**, **Remembered accounts** |

Your role is shown rather than chosen: only [another administrator](./admin.md#naming-an-administrator) changes it.

## Add your name

![The Name and date of birth window, with a first name, a last name and a date of birth filled in](../screenshots/account/profile-desktop.png)

You can give it when you sign up, or at any time after:

1. On the **Account and security** tab, click **Edit profile**.
2. Fill in what you want: a first name, a last name, a date of birth. All three
   are optional.
3. Click **Save**.

Your name then replaces your email at the bottom of the left column. Your email
is still in the menu that opens from the circle beside it. To remove a part, empty its field and
save.

The administrators of the instance see these three in
[the details of your account](./admin.md#seeing-the-details-of-an-account), and no other member does.
BudgetPilot works nothing out from your date of birth.

## Change your email address

You sign in with this address, so BudgetPilot checks that the new one is yours before using it.

1. On the **Account and security** tab, click **Change email address**.
2. Enter the new address and your password. If
   [two-factor authentication](./two-factor.md) is on, enter a code from your
   app too.
3. Click **Get a code**. BudgetPilot sends an email to the new address.
4. Open the link in that email, in the browser you asked from: it fills in the
   code. Or enter the 6 digits yourself.
5. Check the address, then click **Confirm**.

Until then, you keep signing in with the old address. The link and the code work for
10 minutes, as long as you stay signed in to the browser that asked for them. You can close the window to read your
email: **To confirm** stays beside **Change email address**.

Unless whoever runs BudgetPilot turned these emails off, your old address gets one that says the
address changed. Alerts that
went to your old address now go to the new one.

If you see **Save** instead of **Get a code**, whoever runs BudgetPilot has not
set up a mail server. The new address then applies at once, so check it before
you save. Alerts by email stop.

## Change your language

![The Language and currency card, with an Interface language selector reading English](../screenshots/account/language-desktop.png)

On the **Preferences** tab, pick an **Interface language**. The choice takes effect at
once and is remembered for about **400 days**.

Two things about it are worth knowing, because both surprise people:

- **It is stored in the browser, not on your account.** Signing in from a
  second device starts that device on whatever language it negotiates from
  the browser, not on the one you picked here.
- **It overrides your browser's language from then on.** Once you have
  chosen, changing your browser's preferred language no longer moves the
  app; come back here instead.

The **Base currency** beside it decides the currency of every total. See
[currencies and exchange rates](./currencies.md).

**Alerts** at the bottom of that card opens the choice of what BudgetPilot tells
you about. See [alerts](./alerts.md).

## Change how the app looks

![The Appearance card, with a Theme choice of System, Light or Dark and a Main button choice](../screenshots/account/appearance-desktop.png)

On the **Preferences** tab, under **Appearance**:

- **Theme**: **System** follows your device's light or dark setting. **Light**
  and **Dark** stay put whatever the device does.
- **Main button**: **Lime** or **Neutral**, the colour of the main action on
  each screen.

Each choice applies as soon as you pick it, and only to **this browser**, so
another device keeps its own.

## Use discreet mode

![The dashboard with every amount and the account's name replaced by four dots, and Discreet mode with its crossed eye at the foot of the left column](../screenshots/account/amounts-hidden-desktop.png)

Before sharing your screen, or opening the app on a train:

1. Click **Discreet mode**: the eye at the bottom of the left column on a
   computer, or beside the bell on a phone.
2. The amounts turn into four dots, except in the places listed
   below. So do your name, your email and your date of birth in the left column,
   the account menu and the settings.
   Other dates, percentages and the shape of the charts stay.
3. Click **Discreet mode** again to bring them back. The eye is crossed out while it is on.

Pages open already hidden until you show them again. The choice applies
only to **this browser**.

**It hides from someone looking at your screen, and from nobody else.** Exports,
backups, [API access](./api-access.md) and the alerts sent to your phone or your
mail keep the real amounts, and anyone using your open session can show them.

These stay readable:

- the field you are typing in;
- on the administration pages, the names and emails of the other members, and the addresses test emails leave from and go to;
- the address your alerts are sent to;
- an amount or a name written in a text: the label, note or bank details of a transaction, or the
  name of an account, a goal, a rule, a tag, a receipt or an access token;
- the photo of a receipt;
- the cells of your file while you import it, wherever the app shows them to ask what a column
  means, and on the screen that shows how a past import was read;
- exchange rates.

## Make room on a computer

To collapse the left column to its icons, select the logo at the top of the column: it turns
into **Collapse menu** when you point at it. Point at an icon to read its page's name. To bring
the names back, select the logo again, now **Expand menu**.

![The left column open, with the pointer on the logo: it has turned into a button named Collapse menu, with its shortcut Ctrl+B](../screenshots/account/navigation-open-desktop.png)

![The left column collapsed to its icons, with the pointer on one of them and its name, Budgets, beside it](../screenshots/account/navigation-collapsed-desktop.png)

**Ctrl+B**, or **⌘B** on a Mac, does the same, except while you type in a field.

To hide the pages under **Organize**, select that heading. Select it again to bring them back. The
page you are on stays in the column.

This browser remembers both choices.

To reach a page without the column, see [Find anything](./search.md).

## Change your password

1. In **Settings**, open the **Account and security** tab.
2. Under **Security**, select **Change password**.
3. Enter your current password, a code if you use two-factor authentication,
   then the new password twice.
4. Select **Update**.

A new
password needs at least **12 characters**, or more if whoever runs the app asks for it. Common
passwords are refused, and the bars under the field show how hard yours is to guess
([the exact rules](../reference/account.md#password)).

Saving it signs you out everywhere else and keeps you signed in where you are.

If you forgot the current one, log out and select **Forgot password?** on the
sign-in page ([details](../troubleshooting.md#i-forgot-my-password)).

## What a new password or two-factor change ends

If you think somebody else can get into your account, change your password: that
is what removes their access. Turning [two-factor](./two-factor.md) on or off, or
setting it up again, ends the same things.

| What                                                                                                | After the change                                   |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| The browser you are using                                                                           | stays signed in                                    |
| Every other session                                                                                 | signed out, notifications on that browser included |
| A sign-in waiting for its two-factor code                                                           | ended                                              |
| [Access tokens](./api-access.md)                                                                    | revoked: create new ones                           |
| [Alerts](./alerts.md) to another app, such as ntfy, or to another email address than your account's | stopped: set them up again                         |
| Alerts to your account's own email address                                                          | keep coming                                        |
| Your data, budgets and settings                                                                     | unchanged                                          |

The window says so before you confirm. If alerts were stopped, the app tells
you afterwards where to set them up again, and your
[security activity](#check-your-recent-security-activity) keeps a line about it.

A password reset, by email, by an administrator or on the server, signs you out of every
session, this one included, and ends the rest of the list. So does two-factor
removed on the server: only your security activity then says that alerts were
stopped.

## Get an email when your access changes

If the person who runs the instance has set up a mail server, you get an email
when your password, your email address or your two-factor authentication changes, and when somebody
signs in to your account from a browser you have not used lately. There is
nothing to turn on.

The email has no link. If you do not recognise what it describes, do what its
last line says. [What the email says](../reference/account.md#emails-about-access)
has the details.

## See where you are signed in

![The Sessions card: up to three active sessions, each with its device and when it signed in. The others also have a day they were active and a "Log out" button. "Log out other sessions" is beside the title](../screenshots/account/sessions-desktop.png)

Each sign-in creates a session that lasts **30 days**, and ends sooner if
you do not use it for **7 days**, unless the person who runs the instance changed that. When that happens, the sign-in page tells you
why. The card shows the session you are using and the last two you used, each
with its browser and system, such as **Firefox on Linux**. **See all** opens the
whole list, where you can search for a device.

- **Log out** on a row ends that session. The session you are using has no
  button: log out of it from the account menu.
- **Log out other sessions** signs out everywhere else and leaves you
  signed in. It also revokes your [access tokens](./api-access.md), if you have
  any. Logging out one session leaves them alone.

Both ask for your password first. If you use two-factor authentication, you can
select **Use an authentication code** instead. You are not asked again for the
next 15 minutes, or for as long as the instance allows.

A phone you no longer own, or a browser on a shared machine, is a session
here until it expires or goes unused for 7 days. **Log out** ends it now.

## Check your recent security activity

![The Recent security activity page: a list of sign-ins, with the first line opened on its device and the start of its IP address](../screenshots/account/security-activity-desktop.png)

Below the sessions, **Recent security activity** shows the last three things that
happened to how you sign in, and **See all** opens the rest, as far back as lines
are kept. There you can keep only the sign-ins, the failed attempts or the other
events. It holds each sign-in, each wrong password or wrong code, a
recovery code used, two-factor authentication turned on or off, or removed on the server, a password
change or reset, an access token created or revoked, sessions you ended yourself,
alerts sent outside the app turned on, or stopped by a new password or a two-factor change,
and your account suspended, reactivated or logged out everywhere by an administrator. The changes your scripts made through the
[API](./api-access.md) are there too. Repeated wrong passwords, and the changes of
a day, show as one line with a count. Lines are kept for 180 days unless the person who runs the
instance changed that.

Select a line to see where it came from:

- **Device**: the browser and the system, such as "Firefox on Linux".
- **IP address**: the start of the internet address, such as `203.0.113.x`. The
  end is never stored, so everyone on the same network shows the same address.
  Missing when only the address of a proxy in between was known.

When a line counts several wrong passwords or codes, the details are those of
the first attempt, and a sentence says if others came from another device or
address. **Unknown device** means the browser wasn't recognised. A line that
doesn't open was recorded before version 1.6, or was not made by you: a reset of your
password by an administrator or on the server, two-factor removed on the server,
the alerts either one stopped, and a suspension, a reactivation or a logout by an administrator.

If a line is not something you did, change your password. A **Wrong code after
the right password** line means someone typed your password: change it even if
the code stopped them.

## Your accounts

Every import goes into an **account**, and **Settings > Data > Accounts** is
where you manage them.

You do not create accounts here. Your first import makes the first one, and
later imports either reuse it or ask you which one to use.

![The Accounts page: a table with one row per account, its last statement, the net worth line it is linked to, and a menu](../screenshots/account/accounts-desktop.png)

Each row shows the account's name, the last four digits of its number when your
bank printed them, and how many transactions it holds. The count is handy when
two accounts at the same bank have similar names. The actions below are in the
menu at the end of the row (**⋮**).

### Rename

**Rename** changes the name and nothing else. Your transactions and your imports
stay exactly where they are.

BudgetPilot names your first accounts for you, after the bank the statements
came from. One of them may be called **CSV import**, which is what it uses for
files it could not match to a bank. If you have any of those, the page invites
you to give them your own names, and the invitation goes away once you have.

### Archive

**Archive** hides an account from the import screen and changes nothing else.
Its transactions stay where they are and stay visible. Use it for an account you
have closed, so it stops being offered every time you import.

**Reactivate**, in the menu of the same row, brings it back.

An archived account keeps its name and its number, so you cannot reuse either
for a new account while the old one exists.

### Tracked in net worth

**Tracked in net worth** links the account to a line on your [net worth
page](./net-worth.md), or to none. It is offered once you have a line to link to.

Link them and the two become one thing: the balance you track and the statements
you import are about the same account, rather than two separate records of it.

## Check a statement against your transactions

A missing import, a duplicate or a bank fee shows up as a difference between
the balance on your statement and the one your transactions add up to.

1. Go to **Settings > Data > Accounts** and select the account. The **Net
   worth** page has a **Check a statement** link on the card of an account it is
   linked to.
2. Enter the **Statement date** and the **Statement balance**. If the account
   is synced with your bank, the balance the bank last sent is already filled in.
3. Select **Save** the first time, **Compare** after that.

![The Check a statement screen for the current account, with the statement's date and balance entered](../screenshots/account/check-statement-desktop.png)

The first statement sets the account's **starting balance**: what it held
before its first transaction. Import every transaction up to that date first,
because a missing one would end up in the starting balance. The screen shows
the amount it found: check that it looks right. Each later
statement is compared, with one of two results:

- **The transactions add up to this statement.** The statement is recorded and
  becomes the last one.
- **Statement not recorded.** The screen shows both balances, the
  difference, and the three latest transactions since the last statement.
  **See all** opens the whole period on the **Transactions** page. Select one
  to open it, correct it, then compare again. Nothing is recorded until the
  difference is zero.

![A statement that differs: both balances, the difference, and the button that adds an adjustment](../screenshots/account/statement-difference-desktop.png)

### Close a difference you cannot explain

Look for a missing or duplicate transaction first. If you find none, select
**Add an adjustment of**, followed by the amount. BudgetPilot adds one transaction for
the difference, dated on the statement day and named **Statement adjustment**,
and records the statement. No other transaction changes.

The adjustment has no category, and counts as spending or income like any
other transaction. Give it a category if you know what it was. To undo it,
delete it: the difference comes back.

If a transaction from that period is added or deleted later, the account shows the
difference beside its last statement. Compare the statement again. If an earlier
adjustment may no longer be needed, the screen links to it. An adjustment is no longer
needed when the transaction it stood for has come in, or when you deleted the duplicate
it made up for:

- Select **Remove the adjustment of**, followed by the amount.
- If that button is not there, open the link, delete the adjustment, then compare again.

If every adjustment is still needed, add another one.

A missing transaction that your bank dates after the last statement is not
recognized: delete the adjustment yourself.

A statement cannot be dated before the last one. To start again from another
statement, select **Clear the starting balance**: no transaction changes.

### Delete a transaction you already checked

Transactions counted in the last statement are locked, up to its date. An open
transaction shows a padlock and that date. You can still change its category,
nature, tags and split, because they do not move the balance.

To delete one:

1. Open the transaction on the **Transactions** page.
2. Select **Delete**.
3. Select **Unlock and delete**.

The same button appears when you delete an import that holds locked
transactions. The account then shows any difference beside its last statement.

To unlock the whole account, select **Clear the starting balance**.

An account that also holds transactions in another currency cannot be
compared.

## Forget how a file was read

The first time a file has columns BudgetPilot doesn't know, it asks what each one is, then remembers
your answer. It does the same when a file names an account it can't match to one of yours. To be
asked again:

1. In **Settings**, open the **Data** tab.
2. Open **Remembered columns** or **Remembered accounts**.
3. Select **Forget** on the line, then confirm.

Your transactions and your imports don't change.

## Delete your account

This is irreversible. It removes your account and everything in
it: transactions, categories, budgets, rules, net worth history, goals,
tags.

If you are the only administrator and other people have an account, first
[name another administrator](./admin.md#naming-an-administrator). Until then, the
page offers **Open the members** instead of the options below.

1. In **Settings**, open the **Account and security** tab.
2. Under **Danger zone**, at the bottom, select **Show options**.
3. Type the confirmation phrase, then your password, and a code if you use two-factor
   authentication.
4. Select **Delete my account**.

Deleting takes two things, and they answer two different questions.

- **The confirmation phrase** confirms that you mean it. Type it exactly as
  shown, in capitals. It follows the interface language: `DELETE` in English,
  `SUPPRIMER` in French.
- **Your current password** confirms that it is you. When you have an
  authenticator app enabled, a valid six-digit code is required as well. A recovery code is not accepted here.

So a session someone left open cannot delete the account on its own: it also
needs the password, and the code if you have one. If you have lost your
password, [reset it](../troubleshooting.md#i-forgot-my-password) first:
there is no way to delete without it.

Only your own account goes. Other accounts on the same instance are
untouched, and so is the instance itself.

If what you want is a copy of your data before it goes, take one first:
[exporting and restoring your data](./backup-restore.md).

---

For the exact password rules, the session lifetime, and what each control
touches, see the [account reference](../reference/account.md).
