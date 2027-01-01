# Account settings: rules and figures

For anyone checking an exact rule behind the **Settings** screen. For what each
control does, see [your account and settings](../using/account.md).

## Password

|                                  |                                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------- |
| Minimum length                   | **12 characters**, `BP_PASSWORD_MIN_LENGTH`                                             |
| Maximum length                   | **72 bytes**                                                                            |
| Refused                          | common passwords, and those built on the email address or on the app's name or address  |
| Requires the current one         | yes                                                                                     |
| Attempts                         | **20 every 15 minutes** for one session, refused ones included                          |
| Other sessions after a change    | **all revoked**                                                                         |
| The session you are using        | kept, with a new cookie                                                                 |
| [Access tokens](./api.md#tokens) | **all revoked**                                                                         |
| Alerts sent outside the app      | **stopped**, except to the account's own email address and to the browser you are using |

No character-class rule: any mix of characters is accepted, and nothing asks for
a periodic change. These rules apply when a password is chosen. A password set
before them keeps working.

**72 bytes is where bcrypt, the hashing algorithm, stops reading.** A longer
password is refused rather than cut. That is 72 unaccented letters and digits, and
fewer characters with accents or emoji, which take two bytes or more each.

**Common passwords.** A new password is compared, whatever its case, with about
31,000 common passwords of 12 characters or more. The list ships with the app,
so nothing is sent anywhere. It is not a full record of leaked passwords.

**Too close to the account.** A password is refused when fewer than 6 characters
remain once these words are taken out: `budgetpilot`, each part of the
instance's host name, the email address, and the part of it before the `@`.
Words under 4 characters are ignored.

The card in Settings states the session consequence itself, so it is not a
hidden effect.

The bars under a new password rate how hard it is to guess. The rating is made in
the browser and only advises: the rules above decide.

On the page that replaces a temporary password, the temporary one is refused.

**Temporary password.**

|             |                                                                          |
| ----------- | ------------------------------------------------------------------------ |
| Lifetime    | **24 hours** from the reset, `BP_TEMPORARY_PASSWORD_HOURS`               |
| Uses        | one: refused two minutes after its first sign-in                         |
| Its session | ends after one hour, and ends the one a repeated sign-in opened before   |
| Ends        | when a new password is chosen, or at the next reset                      |
| Two-factor  | still asked for                                                          |
| Before 1.8  | one issued by an older version no longer works: reset the password again |

**Forgotten password.**

|              |                                                                                              |
| ------------ | -------------------------------------------------------------------------------------------- |
| Asked for    | **Forgot password?** on the sign-in page                                                     |
| Needs        | a mail server, `ORIGIN`, and `BP_PASSWORD_RESET_MAIL` at **`on`**, its default               |
| Link         | works once, for **1 hour**; any change of password ends it                                   |
| Limit        | 5 requests in 15 minutes per visitor; 10 links a day per visitor and account, 30 per account |
| Ends         | every session, access token and alert to another app or address                              |
| Two-factor   | stays on: the next sign-in asks for its code                                                 |
| Same answer  | whether an account uses the address or not                                                   |
| Confirmation | an [email to the account's address](#emails-about-access), with no link                      |

A refused new password says which rule it broke. A wrong current password has its
own message.

## Email address

|                      |                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Needs                | the password, and a two-factor code when two-factor is on                                                                                  |
| In use               | once the code sent to the new address is entered; at once without a mail server                                                            |
| Code                 | 6 digits, **10 minutes**, 5 tries, only in the session that asked                                                                          |
| Limit                | 5 codes in 15 minutes, 10 a day per member and per address, codes for alerts included                                                      |
| Used by someone else | same answer with a mail server, and that address is told, without a code; refused without one                                              |
| Old address          | gets an [email](#emails-about-access), with no link                                                                                        |
| Alerts by email      | follow the account to a confirmed address, stop at an unconfirmed one; another address in use is kept; one waiting for its code is dropped |
| Sessions             | stay signed in                                                                                                                             |
| Forgotten password   | a link sent before the change no longer works                                                                                              |
| Invitations          | one sent to the old address is not changed                                                                                                 |

## Confirming an address at sign-up

|                      |                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Asked for            | when sign-up is open to anyone and a mail server is set; not for the first account, an invitation or an account an administrator creates                                                               |
| Account              | created once the code is entered; until then the server stores nothing that was typed, only hashes for the limits                                                                                      |
| Code                 | 6 digits, **10 minutes**, 5 tries, only in the browser that asked                                                                                                                                      |
| Limit                | 5 sign-ups or codes in 15 minutes per visitor; 10 codes a day per visitor and address, 30 per visitor, 30 per address; visitors hidden by a proxy count as one for the 15 minutes, and not for the day |
| Used by someone else | same answer, and that address is told, without a code                                                                                                                                                  |

## Emails about access

|                     |                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Sent when           | the password changes or is reset; the email address changes; two-factor is turned on, off or replaced; a sign-in comes from a new browser |
| Goes to             | the account's address, the old one when it changes                                                                                        |
| Needs               | a mail server, and `BP_SECURITY_MAIL` at **`on`**, its default                                                                            |
| Says                | what happened, when (UTC), the browser and system when it was the account itself, and what to do                                          |
| Never holds         | a link, an IP address or an amount                                                                                                        |
| New browser         | no sign-in from the same browser and system in the [security activity](#recent-security-activity)                                         |
| Turned off in Admin | every administrator gets one last email that says so                                                                                      |
| Not sent for        | the sign-up, a refused sign-in                                                                                                            |
| Limit               | 20 a day to one address for changes, and 20 for sign-ins; a reset by somebody else is always told                                         |
| If it fails         | the change stands; the email is not sent again                                                                                            |

## Sessions

|             |                                                                                        |
| ----------- | -------------------------------------------------------------------------------------- |
| Lifetime    | **30 days** from sign-in, `SESSION_TTL_DAYS`                                           |
| Unused      | ends **7 days** after the last use, `BP_SESSION_IDLE_TIMEOUT_HOURS`                    |
| Created     | one per sign-in                                                                        |
| Shown       | three in Settings, each active one under **See all**: device, sign-in, last active day |
| Current one | listed first, with no day; log out of it from the account menu                         |
| Its cookie  | replaced by every change that needs a confirmation                                     |
| Logging out | asks for the password or a code, then not for 15 min, `BP_ACCESS_CONFIRMATION_MINUTES` |

A session ends when it expires, when it goes unused for 7 days, when it is
logged out from this page, or when another session changes the password or turns
two-factor authentication on or off. An ended session leaves the list. A
visitor whose session ended from going unused is told so on the sign-in page.

**The device is a hint, not proof.** It is a browser and a system, such as
"Firefox on Linux", read once from what the browser says about itself when it
signs in. Only those two names are stored, never the full text the browser sent.
A browser can claim to be another one: a browser built on Chrome often reads as
Chrome, and a phone or tablet that asks for desktop sites reads as a computer.
When only one of the two is recognized, the list shows that one. When neither
is, or when the session signed in before version 1.6, it shows "Unknown device".

The app records a use at most once an hour, so the list shows a day and not a
time. If the last use was just after midnight, it can show the day before.

On a phone, the sign-in time is in the list only when two sessions have the same
device. The window that confirms logging one out always shows it.

**One factor is enough to log other sessions out.** The window asks for your
password or, with two-factor authentication on, a code from your authenticator
app, whichever you choose. A recovery code is not accepted there. For the next 15
minutes this session logs others out without asking again. Logging one out does
not extend the 15 minutes, and saving any other confirmed change, such as a new
password, ends them. The other sensitive actions ask every time.

**Confirming replaces the cookie of the session you are using.**
Every action that asks you to confirm does this when the change it
confirms is saved: changing it, logging out sessions, turning two-factor on or
off, restoring a backup, and the admin actions. The session stays the same one,
with the same 30 days counted from its sign-in; the change counts as a use, and
the cookie that proves the session is replaced. A copy of the
old cookie, taken from this browser before that moment, stops working. An action
that is refused after you confirmed changes nothing, the cookie included.

**Signing in ends the session the browser already held.** A browser that signs
in again, as the same account or another one, does not leave its previous
session open behind it.

## Recent security activity

|                 |                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------- |
| Lines shown     | the last **3** in Settings, all of them under **See all**                                |
| Kept            | **180 days**, `BP_SECURITY_EVENTS_RETENTION_DAYS`                                        |
| Device          | browser and system, the same hint as in the sessions list                                |
| IPv4 address    | first three numbers, shown as `203.0.113.x`                                              |
| IPv6 address    | first 48 bits, shown as `2001:db8:abc:x`                                                 |
| Repeated errors | one line for up to 24 hours, with the details of the first attempt                       |
| Without details | lines from before version 1.6, and a password reset by an administrator or on the server |

The full address is never stored. A mobile connection or a VPN changes the
address, so an unfamiliar one isn't proof of a break-in. An administrator's
reset shows no details because they would be the administrator's own. A reset
[on the server](../troubleshooting.md#reset-it-on-the-server) has none to show.

## Language

|           |                               |
| --------- | ----------------------------- |
| Stored in | a cookie, `PARAGLIDE_LOCALE`  |
| Lifetime  | **400 days**                  |
| Scope     | that browser, not the account | that browser, not the account |
| Applies   | immediately                   |

Because it is a cookie rather than an account field, the same account on two
devices can render in two languages, and each device keeps its own choice.

The cookie is written the first time a page hydrates, and from then on it
takes precedence over the browser's `Accept-Language`. So changing the
browser's preferred language no longer changes the app: this control does.

Adding a language is an install-level change, not a setting:
[configuration](../configuration.md).

## Base currency

|           |                                                                 |
| --------- | --------------------------------------------------------------- |
| Stored in | the account, so every device shows the same totals              |
| Default   | EUR                                                             |
| Choices   | the ISO 4217 currencies listed in [currencies](./currencies.md) |
| Effect    | every total is shown in it; no stored amount changes            |

## Appearance

|           | Theme                           | Main button                   | Income and success                          | Expenses                                   |
| --------- | ------------------------------- | ----------------------------- | ------------------------------------------- | ------------------------------------------ |
| Choices   | **System**, **Light**, **Dark** | **Lime**, **Neutral**         | **Green**, **Blue**, **Violet**, **Custom** | **Red**, **Plum**, **Neutral**, **Custom** |
| Default   | **System**                      | **Lime**                      | **Green**                                   | **Red**                                    |
| Stored in | a cookie, `bp-theme`            | a cookie, `bp-primary`        | a cookie, `bp-gain`                         | a cookie, `bp-expense`                     |
| Lifetime  | 1 year                          | 1 year                        | 1 year                                      | 1 year                                     |
| Scope     | that browser, not the account   | that browser, not the account | that browser, not the account               |

**System** follows the device's light or dark preference, and changes with it.

**Income and success** colors the amounts, bars, and curves of money in, and the messages that say an
action worked. **Expenses** colors the amounts, bars, and curves of money out. Errors, deletions,
losses, and budgets gone over stay red. An exported PDF keeps green and red.

**Custom** takes any color, from a picker or a code such as `#1a7f5a`. The app darkens or lightens it
where needed, so text stays readable in both themes.

## Navigation column

|           |                               |
| --------- | ----------------------------- |
| Choices   | **open**, **collapsed**       |
| Default   | **open**                      |
| Stored in | a cookie, `bp-nav`            |
| Lifetime  | 1 year                        |
| Scope     | that browser, not the account |

On a computer only. A phone keeps its bar at the bottom of the screen.

The **Organize** group folds the same way: open by default, kept for 1 year in that
browser, in the cookie `bp-nav-folded`.

## General search

| Item                     | Value                                                             |
| ------------------------ | ----------------------------------------------------------------- |
| Opens with               | Ctrl+K, ⌘K on a Mac, or **Search**                                |
| Finds                    | pages, settings, categories, accounts, tags, transactions         |
| Matches                  | every word typed, in any order, accents and capitals ignored      |
| Transactions             | the whole text typed, in the name; the latest 3; from 2 letters   |
| A phrase                 | filters **Transactions**: category, account, tag, type, period    |
| Languages of a phrase    | English and French, mixed or not                                  |
| Longest phrase           | 12 words, 120 characters                                          |
| Lines per group          | 5                                                                 |
| Recent list              | the last 3 lines opened, transactions excluded                    |
| Recent list is stored in | a cookie, `bp-recent`, for 1 year: kinds and identifiers, no name |

Pages an account cannot open are left out: the administration for a member, the
API page where the instance turned the API off. What is typed is not logged by
the app and is not sent to another service.

## Name and date of birth

|               |                                                                                      |
| ------------- | ------------------------------------------------------------------------------------ |
| Required      | no, each of the three on its own                                                     |
| Given         | at sign-up, or later in **Settings**, **Account and security**                       |
| Name          | up to **100 characters** a part, with at least one letter, no control character      |
| Date of birth | a real day, not in the future                                                        |
| Read by       | you and the administrators; a backup holds them, the export of transactions does not |
| Logs          | never written there                                                                  |

## Discreet mode

|           |                                                     |
| --------- | --------------------------------------------------- |
| Choices   | on, off                                             |
| Default   | off                                                 |
| Stored in | a cookie, `bp-amounts`                              |
| Lifetime  | 1 year                                              |
| Scope     | that browser, not the account                       |
| Covers    | amounts, and your own name, email and date of birth |
| Unchanged | exports, backups, API answers, alerts sent to you   |

## Rows per page

|           |                               |
| --------- | ----------------------------- |
| Choices   | 25, 50, 100                   |
| Default   | **25**                        |
| Stored in | a cookie, `bp-rows`           |
| Lifetime  | 1 year                        |
| Scope     | that browser, not the account |

The menu is under the lists of [transactions](../using/transactions.md#show-more-transactions-per-page),
rules, categories and imports. One choice serves them all.

## Columns

|              |                                                                                       |
| ------------ | ------------------------------------------------------------------------------------- |
| Table        | [transactions](../using/transactions.md#choose-and-move-the-columns), on wide screens |
| Default      | Date, Label, Category, Tags, Amount                                                   |
| Can be added | Account, Nature, Note                                                                 |
| Cannot leave | Label, Amount                                                                         |
| Stored in    | a cookie, `bp-columns-transactions`                                                   |
| Lifetime     | 1 year                                                                                |
| Scope        | that browser, not the account                                                         |

## Export format

|           |                               |
| --------- | ----------------------------- |
| Default   | the first format offered      |
| Stored in | a cookie, `bp-export`         |
| Set       | once an export has downloaded |
| Lifetime  | 1 year                        |
| Scope     | that browser, not the account |

## How far ahead a screen looks

|           | Upcoming bills, dashboard     | Forecast, Reports             |
| --------- | ----------------------------- | ----------------------------- |
| Values    | the next 7, **30** or 90 days | 1, **3** or 6 months          |
| Stored in | a cookie, `bp-bills`          | a cookie, `bp-forecast`       |
| Lifetime  | 1 year                        | 1 year                        |
| Scope     | that browser, not the account | that browser, not the account |

The value in bold is the one used until you choose.

## Deleting the account

|                     |                                                             |
| ------------------- | ----------------------------------------------------------- |
| Confirmation phrase | follows the locale: **`DELETE`** (en), **`SUPPRIMER`** (fr) |
| Also requires       | the current password, plus a TOTP code when enabled         |
| Scope               | the current account only                                    |
| Refused to          | the only administrator, while other accounts exist          |
| Reversible          | no                                                          |

The phrase confirms intent; the credential authenticates. The phrase alone
used to be enough, which meant an open session could delete the account with
nothing the session holder had to know. Deletion now re-verifies the current
password, and a valid six-digit code when an authenticator app is enabled,
the same pair `Disable two-factor` asks for. The check is rate limited for the
session that makes it, so a wrong password or code is throttled rather than
being an unlimited guessing oracle, and wrong guesses from another session
never lock this one out.

The phrase also follows the interface language now, so an English instance
asks for `DELETE` rather than the French `SUPPRIMER` it displayed before.

One consequence worth stating: a member who has lost their password can no
longer delete their own account from the interface. That is the point of the
change, not a regression; the password must be
[reset](../troubleshooting.md#i-forgot-my-password) first. Changing it in Settings
is no way around, because that asks for the current one.

An instance with other accounts keeps at least one administrator, so its only
administrator has to [name another](../using/admin.md#naming-an-administrator)
first. Alone on the instance, they can delete their account: the invitations still
open end with it, and the next account created is the first one again.

Deletion removes transactions first and the user afterwards, rather than
relying on the database's cascade order. Both orders delete the same rows on
SQLite and MySQL; on PostgreSQL the cascade reaches `Category` before
`Transaction`, and `TransactionSplit` restricts on the category, so the
delete would fail outright for any account that has ever split a
transaction.

## Accounts

The accounts your statements are filed into. Created by importing or by the
bank sync, never created here.

|                                  |                                                         |
| -------------------------------- | ------------------------------------------------------- |
| Name length                      | **120 characters**                                      |
| Two accounts with the same name  | refused, accents and case ignored                       |
| Two accounts with one identifier | refused                                                 |
| Archived accounts count for both | yes, for as long as the account exists                  |
| What a row shows                 | name, identifier fragment when known, transaction count |

**Rename** writes the name and the folded key derived from it, and nothing else. **Archive** writes the archived
flag and nothing else: transactions, imports and the net worth link are
untouched, and the account stops being offered as an import destination.

**Tracked in net worth** links the account to one net worth line, or to none.
Only a linkable net worth account can be chosen, which is the same rule
[savings goals](./savings-goals.md) apply. This is the only place the link is
set **by hand**; the bank sync sets it for the accounts it creates. It used to
be a field on the import form, which asked about an account on a screen about a
file.

The invitation to rename appears only while at least one account still carries
the name BudgetPilot gave it, and clears itself when the last one is renamed.

Three rules hold for every write here: the account is resolved against your own
accounts in the same query that reads it, an account that does not resolve is
refused as not found whether it is missing or somebody else's, and a request
that posts anything beyond the field the form owns sets nothing.

## What Settings does not do

|                      | Where instead                                                       |
| -------------------- | ------------------------------------------------------------------- |
| Change your own role | only another administrator, in [the admin panel](../using/admin.md) |
| Create a tag         | on a transaction, see [tags](../using/tags.md)                      |
| Create an account    | by importing a statement, see [imports](./imports.md)               |
| Add a language       | [configuration](../configuration.md)                                |

## Related

- [Two-factor authentication](./two-factor.md), the other half of the
  security section.
- [Backup and restore](./backup-restore.md), for the export and restore
  buttons on the same page.
- [Imports](./imports.md), for how a statement is attributed to one of the
  accounts listed here.
