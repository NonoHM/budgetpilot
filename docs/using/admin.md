# The admin panel

Only an administrator sees it, and only administrators can reach `/admin`.
It manages the people on the instance, not the money in it. To open it,
open the account menu and select **Administration**.

![The admin panel, Members tab: a table of users with their role, creation date and transaction count](../screenshots/admin/users-desktop.png)

The first account created on an instance becomes an administrator, and an
administrator can [name others](#naming-an-administrator). Who may
create an account at all is a setting, in the **Settings** tab.

The page has three tabs. **Members** lists the accounts, **Invitations** the
sign-up links that nobody has used yet, and **Settings** holds the settings of
the whole instance.

## The user table

One row per account, oldest first, 50 to a page. Each shows the email,
the role (**Admin** or **Member**), the date the account was created, and
how many transactions it holds.

Your own row carries **You** and has no menu: you can't change your own role,
or suspend, delete or reset yourself, from here.
If you forgot your own password, use **Forgot password?** on the sign-in page, or
[reset it on the server](../troubleshooting.md#reset-it-on-the-server).

### Finding an account

Past ten accounts, a search and a filter show above the table.

- To find an account, type a part of its name or of its email.
- To see only the administrators or only the members, choose a role.

The count beside the page numbers follows the search. It stops at **10,000+**,
and so do the pages: to reach an account further down, search for it. The search
is in the address of the page, so you can bookmark it.

### Seeing the details of an account

To open the details of an account, select its row. They show:

- the name, the email, and the date of birth when the member gave them;
- the role, and the date the account was created;
- whether the account is suspended, and since when;
- when the account was last used, and how many sessions are open;
- whether two-factor authentication is on;
- whether the password is a temporary one;
- how many access tokens still work;
- how many transactions, categories and budgets the account holds.

An administrator sees these counts only, never the transactions themselves.
**Unknown** as the last activity means that no session of this account is
recorded.

### Naming an administrator

An administrator can do everything on this page, including deleting accounts. A
second one can reset your password if you forget it.

1. Open the **⋮** menu at the end of the member's row, and select
   **Make administrator**.
2. Type your password, and your two-factor code if the page asks for one.
3. Select **Give the role**.

If administrators [must use two-factor authentication](#requiring-two-factor-authentication),
the page asks them to set it up first.

To take the role back, select **Remove administrator role** in the same menu. The
person can no longer open this page, from the next page they load. Their account
and its data stay, and so do the invitations they created: to end one, select
**Revoke** in the **Invitations** tab.

Only another administrator can change your role, so the instance always keeps one.
For the same reason, the only administrator can't
[delete their own account](./account.md#delete-your-account) while other people
have one.

### Suspending a member

To keep somebody out without losing anything of theirs, suspend the account
instead of deleting it.

1. Open the **⋮** menu at the end of the member's row, and select **Suspend**.
2. Check what the window says it ends, then type your password, and your
   two-factor code if the page asks for one.
3. Select **Suspend**.

| While the account is suspended | What happens                                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Sign-in                        | Refused with the same words as a wrong password, so tell the person yourself. **Forgot password?** sends nothing |
| Sessions and access tokens     | Ended at once                                                                                                    |
| Bank sync and alerts           | Stopped                                                                                                          |
| Invitations the person sent    | Revoked                                                                                                          |
| Data                           | Kept                                                                                                             |

To let the person back in, select **Reactivate** in the same menu. They sign in
with the same password. Their sessions, their access tokens and the invitations
they had sent do not come back, and the alerts that came up meanwhile are not sent.
Alerts in a browser have to be turned on again in that browser.

You can't suspend yourself, and a suspended administrator no longer counts as
one, so the instance always keeps an administrator who is not suspended.

### Logging a member out everywhere

When somebody lost a phone, or left a computer signed in, select **Log out
everywhere** in the **⋮** menu of their row. It ends their sessions on every
device, turns off the alerts in those browsers, and revokes their access tokens. Their password stays the same. If
somebody else may know it, [reset it](#resetting-a-password-or-deleting-an-account)
instead. The menu shows this action only when there is a session or a token to end.

The person sees each of these actions in their **Recent security activity**.

### Resetting a password or deleting an account

| Action         | What it does                                                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Reset password | Issues a temporary password, signs that user out everywhere, revokes their access tokens and stops their alerts to another app or address |
| Delete         | Removes the account and everything in it                                                                                                  |

To find these actions, open the **⋮** menu at the end of the row, or the
details of the account. Each one asks for your password first.

**Reset password** shows the temporary password once, in a window, for you to
pass to the person yourself. It is never emailed. They are asked to choose a new one when they next sign in.

The temporary password works once, within 24 hours. The window and the details
of the account show until when. If that time has passed, reset the password
again. If sign-ins kept answering « Too many attempts » until then, somebody may be
[guessing passwords](../ban-failed-sign-ins.md): block them first. To change the 24 hours, use **Settings** > **Temporary password**.

Until the person has chosen a password, you can sign in as them, unless they use
two-factor authentication: the page then asks for their code. The window says
so before you confirm. The person sees that an administrator reset their
password, and when, as they choose the new one.

It does **not** get somebody past two-factor authentication. If that is what
they are stuck on, read
[what happens when you lose access](./two-factor.md#if-you-lose-access):
there is no button for it, only a
[command on the server](../troubleshooting.md#i-lost-my-two-factor-device).

**Delete** is irreversible and takes the account's transactions, categories,
budgets, rules, net worth history, goals and tags with it.

## Invitations

An invitation is a **single-use sign-up link** you create here and pass to
the person yourself.

![The Invitations tab: an optional email field, a Create invitation button, and a table listing a pending invitation with its expiry and a Revoke action](../screenshots/admin/invitations-desktop.png)

1. Open the **Invitations** tab.
2. Optionally type the address the invitation is for. Leaving it empty makes
   a **generic link** anyone holding it can use, once.
3. Press **Create invitation**.
4. **Copy the link now.** It is shown once and cannot be shown again after
   you leave the page.
5. Send it however you like. Nothing is emailed.

If you named an address, the link only works for that address: signing up
with a different one is refused.

Pending invitations are listed newest first, with the date they expire, and
**Revoke** ends one early. One that has expired stays in the list, marked
**Expired**, until you revoke it. Past ten invitations, you can search by email
and show only the valid ones or only the expired ones. An invitation expires by itself after **3 days** by default.
**Settings** > **Sign-up** > **Invitation validity** changes that for the next ones.

## Creating an account directly

**Create a user** takes you to the ordinary sign-up form. Because you are
already signed in as an administrator, it does not ask for the bootstrap
token, so you can create an account by typing its email and password
yourself instead of sending a link. A name and a date of birth are optional.

Use an invitation when the person should choose their own password. Use this
when they should not, or cannot.

## Changing the instance's settings

The **Settings** tab holds who can create an account, how long a session
lasts, whether exchange rates are downloaded, which services members may use
for their alerts, whether they and their AI assistants can reach their account through the API, and how
much room their receipts take. The settings are in categories. Each one has a page of its own:

| Category                 | What you decide there                                                                                                                                                                                                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sign-up**              | who can create an account, how long an invitation is valid, the currency of a new member, the shortest password                                                                                                                                                                                       |
| **Sign-in**              | two-factor authentication, how long a session lasts, how long a confirmed password counts, whether a forgotten password can be chosen again by email, whether a member is told by email of a change to how they sign in, how long a temporary one can be used, how long the security activity is kept |
| **Alerts and email**     | which services members may send their alerts to, and the test of the mail server                                                                                                                                                                                                                      |
| **API access**           | access by token, AI assistants, how long a token lives, how many a member may have, and the limits                                                                                                                                                                                                    |
| **Imports and backups**  | how large a statement or a backup can be, and how many days can separate the two sides of a transfer                                                                                                                                                                                                  |
| **Receipts and exports** | the size of a receipt, the room of each member, the exports per 15 minutes, and the PDF style                                                                                                                                                                                                         |
| **Rates and prices**     | exchange rates from the European Central Bank, and [prices of investments](#turning-on-the-prices-of-investments)                                                                                                                                                                                     |
| **AI**                   | whether the AI features can run                                                                                                                                                                                                                                                                       |

[The configuration page](../configuration.md#settings-on-the-admin-page) gives the variable behind each.

To change one:

1. Open the **Settings** tab, and select a category. The API request limits are
   under **Limits**, at the end of **API access**.
2. Choose a value, or use the switch. A list marks the default.
3. Type your password, and your two-factor code if the page asks for one.
4. Press **Apply**.

![The Settings tab of the admin panel: the list of categories, and beside it the settings of Sign-up, one line each](../screenshots/admin/settings-desktop.png)

The change applies at once, or within a minute on a second server that shares
the database, and **Saved** shows beside the title of its category. When a change ends sessions or deletes activity, the
confirmation says how many before you apply it. After a first confirmation,
the everyday settings are saved without asking again for 15 minutes. The ones
that decide who gets in, and for how long, ask every time.

**Set in .env** beside a value means the server's configuration fixes it. See
[settings on the admin page](../configuration.md#settings-on-the-admin-page).

### Requiring two-factor authentication

1. Turn [two-factor authentication](./two-factor.md#turn-it-on) on for your own
   account. The page asks for it first, so that you cannot lock yourself out.
2. In the **Settings** tab, select **Sign-in**, and set **Two-factor
   authentication** to **Administrators** or **Everyone**.
3. Read how many accounts have to set it up, then confirm with your password and
   a code.

![The confirmation before requiring two-factor authentication: the number of accounts to set up, then the password and code fields](../screenshots/admin/require-two-factor-desktop.png)

Those accounts are taken to the setup page the next time they open the app. What
each value does, and the way out if something goes wrong, is in
[configuration](../configuration.md#require-two-factor-authentication).

### Turning on the prices of investments

BudgetPilot can read the prices of the positions members hold: shares and funds once a day,
cryptocurrencies twice a day. Each has its own setting, and both are **off** until you turn them on.

1. In the **Settings** tab, select **Rates and prices**.
2. For shares and funds, choose **Yahoo Finance** or **EODHD** beside **Prices of investments**.
   EODHD needs its key in `.env` first.
3. For cryptocurrencies, turn on **Prices of crypto (CoinGecko)**. It needs no key.
4. Read [the terms of the source](../configuration.md#prices-of-investments). You accept them, not
   the app.
5. Confirm.

![The confirmation before turning on the prices of crypto: what is sent to CoinGecko, codes and the address of the server](../screenshots/admin/crypto-prices-desktop.png)

Only the codes, and what a member types to find one, leave the instance, never an amount or a
quantity. EODHD, and CoinGecko if you set one, also receive their key. The source sees the address
of your server too. [Configuration](../configuration.md#prices-of-investments) has the variables and
the terms of each source.

### Sending a test email

The mail server is set in `.env`, by whoever runs the instance:
[configuration](../configuration.md#mail) has the lines to paste. Until then,
**Mail server** says **Not set up**.

1. In the **Settings** tab, select **Alerts and email**, then go to **Email**.
2. Press **Send a test**. The message goes to the address of your own account.
3. Look for it in your mailbox, then in the spam folder.

![The Email section: the mail server, the sender address, and the button that sends a test](../screenshots/admin/mail-desktop.png)

When the test fails, the page names the setting to check.

Once the server is set, members can ask for
[their alerts by email](./alerts.md#get-alerts-by-email). To close that, turn off
the **Email** switch at the top of the same page.

## Choosing the PDF style everyone starts from

The PDF export can carry your organization's or your household's logo, font and colors.

1. In the **Settings** tab, select **Receipts and exports**, then **Customize**.
2. Make the same choices as for
   [your own style](./transactions.md#changing-how-it-looks). Each is saved at once.

Every member starts from this style and can change it in their own settings. A
member who already chose a style keeps it. **Back to the starting style** brings
BudgetPilot's own look back.

Every member can see the logo and use the font you choose here. This style is in a copy of the
database, not in a member's backup file. Each change is written to the
server log, without the logo or the font.

## Halting AI for everyone

**AI**, the last category of the **Settings** tab, says whether AI can run on this
instance. **Enabled** means it is turned on. **Off** means it is turned
off in the instance's configuration. **Halted** means every request to the AI
model is refused, for every member, until an administrator resumes it.

To halt AI, press **Halt AI**.

It takes effect at once: a request the model is answering is stopped, and new
ones are refused. The page then shows who halted it and when. It stays halted
after the server restarts, and after the account that halted it is deleted. Any
administrator can resume it.

To resume AI, follow these steps:

1. Press **Resume AI**.
2. Type your password, and your two-factor code if you use one.
3. Press **Resume AI**.

Halting asks for no password, so you can act quickly. Resuming asks for it,
because it turns AI back on for everyone.

If AI is off in the instance's configuration, the section says so. A halt you
set then still applies once AI is turned on. Each halt and each resume is
written to the server log.

---

For registration modes, the bootstrap token, and the settings behind all of
this, see [configuration](../configuration.md#who-can-create-an-account). For
what a halt does to the model connection, see
[the local model connection](../reference/ai-model.md#halting-every-model-call).
