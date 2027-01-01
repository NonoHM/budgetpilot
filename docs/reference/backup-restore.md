# Backup and restore: contents, limits and checks

What a backup holds, what restoring does, and what is refused. For the steps, see
[exporting and restoring your data](../using/backup-restore.md).

## The file

|                |                                                                                        |
| -------------- | -------------------------------------------------------------------------------------- |
| Format         | JSON, `formatVersion: 1`                                                               |
| With receipts  | a zip holding that JSON as `budgetpilot-backup.json` and the files in `receipts/`      |
| Name           | `budgetpilot-backup-YYYY-MM-DD.json`, or `.zip`                                        |
| Scope          | one account, the one that exported it                                                  |
| Upload ceiling | **20 MB** for the JSON by default, `BP_BACKUP_MAX_MB`; each receipt is sent on its own |

## What it contains

Thirty top-level keys:

`formatVersion`, `exportedAt`, `userEmail`, `baseCurrency`, `profile`, `dashboardLayout`, `accounts`,
`categories`, `importBatches`, `columnMappings`, `importSourceSignatures`, `transactions`,
`deletedTransactions`, `monthlyBudgets`, `categoryRules`, `categorizationRules`,
`categoryNatureMappings`, `netWorthAccounts`, `netWorthSnapshots`,
`savingsGoals`, `bankConnections`, `recurringStreamActions`,
`scheduledTransactions`, `tags`, `transactionTags`, `transactionSplits`, `memberRates`,
`receipts`, `alertSettings`, `pdfStyles`.

`profile` holds the first name, last name and date of birth you gave, each `null` when you gave
none. Version 1.6 and earlier refuse a backup written since, which always holds it. `memberRates` holds the exchange rates you typed, each with its currency,
date and rate. `scheduledTransactions` holds the recurring payments you
declared on **Upcoming bills**. `alertSettings` holds the alerts you chose, with
their amounts. `pdfStyles` holds the look you chose for your PDFs, with your logo and your font.

`deletedTransactions` holds what keeps a deleted bank or file transaction from coming back: its account,
its day and a SHA-256 of what identifies it, never its label or amount. Version 1.7 and earlier refuse a
backup that holds this key. In a backup from before it, nothing says what was deleted, so the next sync or
import can add it again.

In `netWorthAccounts`, an investment account that holds positions also has `positions` and
`cashCents`, the cash beside them. An account without positions has neither. A position whose
price is in another currency also has `quotedPrice` and `quotedCurrency`, and one with an
automatic price has `priceSource` and `priceCode`.

`receipts` holds one entry per receipt: its transaction, its name, its format,
its size and the SHA-256 of its bytes. A receipt that isn't linked yet has no
transaction, and the date it was added instead. The bytes themselves are only in the zip.

This list is checked against the export's own schema by a test, so it cannot
drift from what the file actually contains. It said nineteen for a while, and
was wrong by one.

## What it does not contain

| Absent                   | Consequence                                                  |
| ------------------------ | ------------------------------------------------------------ |
| Your password            | a restore cannot move your credentials                       |
| The two-factor secret    | two-factor stays as it is on the target account              |
| Recovery codes           | as above                                                     |
| Sessions                 | restoring signs nobody in or out                             |
| Access tokens            | the ones of the target account keep working                  |
| Raw imported statements  | the app never stores them; only the run's record             |
| Other accounts           | the export is per account, not per instance                  |
| Account number fragments | the last characters of an IBAN never leave the DB            |
| Fetched exchange rates   | fetched again from the ECB after a restore                   |
| Alerts already seen      | an alert can show as new again after a restore               |
| Where alerts are sent    | addresses and browsers are secrets; the target keeps its own |
| Theme and language       | kept per browser, in a cookie, not in the account            |

Verified on a real export: `passwordHash`, `totp` and `session` appear
nowhere in the file.

## Account number fragments, and the import memory

When a statement names the account it belongs to, the app keeps at most **four
characters from the end** of that IBAN or account number, so it can show you
`···4417` and recognise the same account next time. Four characters are not a
payment instrument, but among one holder's own accounts they are exactly the
attribute that tells them apart, so they are treated as a data class of their
own.

**They are not in the backup, and that follows from what the backup is.** The
file is plain JSON with no encryption of any kind: no cipher, no passphrase,
no key derivation. You download it, mail it to yourself, drop it in a cloud
folder. Anything written into it has left every control this application has,
which is why this one value stays in the database.

**Remembered accounts are not in the backup either.** When a statement names an
account number none of your accounts carries, the app asks which account it
belongs to and remembers the answer (**Settings**, **Data** tab, **Remembered accounts**). That
memory is keyed on the number itself, through a keyed hash whose key is
derived from this instance's own secret, so it would never match on another
instance, and each entry shows the number's last four characters. A restore
deletes them with the rest of your data and cannot put them back: after a
restore, each such account asks once again.

`importSourceSignatures` is still a key of the file, and is always empty. It
held an older memory keyed on a file's column layout; files written before
1.2 may carry entries, which a restore reads and ignores.

So, after restoring:

| The account                                 | What it does on its next statement     |
| ------------------------------------------- | -------------------------------------- |
| never had a number                          | recognised as before, nothing to do    |
| was recognised by its number, or remembered | may ask you once, then remembers again |

`userEmail` is **informational**. Restoring a file whose `userEmail` names
somebody else succeeds, measured rather than assumed, because the target is
always the account
performing the restore. It is a label recording where the file came from,
never a check on where it may go.

`baseCurrency` is the currency your totals are shown in. A restore sets it on
the account. A file written before this key existed leaves it unchanged. The
exception is a member still on the currency the instance gives new members, when
that is not euros: they go back to euros, the only currency totals could be in
at the time. Each bank account keeps its own.

`profile` replaces the name and date of birth of the account. A file written
before this key existed leaves them unchanged.

`dashboardLayout` is the place and size of the dashboard's blocks (`grid`), their
order on a phone (`order`) and which are off the page (`hidden`),
or `null` for the default layout. A restore sets it on the account. A file
written before this key existed leaves it unchanged, and a block the version
restoring it does not have is dropped.

## What restoring does

A **full replacement**, inside one database transaction:

1. Every row belonging to the account is deleted, in dependency order.
2. Everything in the file is recreated, with fresh identifiers.

Two accounts from the same kind of import whose names differ only in case or
accents, such as Livret and LIVRET, come back as two accounts, never one. The
second gets a short code after its name, such as `LIVRET · 3fa91c`. You can
rename it from the **Accounts** section on the **Data** tab of **Settings**.

An archived account comes back archived. A file exported before backups
recorded this has no `archivedAt` on any account, so every account comes back
active: in the **Accounts** section, select **Archive** again for each one.

The zip is opened in the browser, never on the server. The browser sends the
JSON, then each receipt that has no file yet. The server matches a file to its
entry by the hash of its bytes and gives it the same checks as a new upload, so
a file the backup does not list is refused. A receipt already on the server with
the same bytes keeps its file and is not sent.

There is no merge mode and no undo. If any step fails, the transaction rolls
back and the account is left as it was.

Deleting in a fixed order rather than relying on cascades is deliberate:
`TransactionSplit` hangs off both `Transaction` and `Category`, and it
restricts on the category, so an order chosen by the engine fails on
PostgreSQL for any account that has ever split a transaction.

## What the validator checks

| Checked                                  | Not checked                                  |
| ---------------------------------------- | -------------------------------------------- |
| `formatVersion` is exactly 1             | that the file came from your instance        |
| Every required section is present        | that `userEmail` matches you                 |
| Field types and string lengths           | that identifiers are unique within a section |
| **Currency codes and exponents**         |                                              |
| References resolve between sections      |                                              |
| **Each split's parts sum to its parent** |                                              |
| Part counts stay within bounds           |                                              |

The sum check is the one worth naming, because it is a money invariant
rather than a structural one. `replaceSplits` enforces it on the write path
the editor uses; a restore bulk-inserts and never reaches that service, so
the same rule is enforced again before anything is written. Without it a
hand-edited file could carry a part whose sign opposed its parent, and the
resulting rows would be indistinguishable from legitimate ones forever
after.

String bounds are 191 characters, MySQL's `varchar` default, on every
engine, so a value one engine could not store is refused everywhere rather
than reaching an insert on one.

Currency codes are checked for **shape** first. A code must be three
uppercase letters, which is what ISO 4217 uses. The rates you
typed are stricter: their currency must be in the app's
[list of currencies](./currencies.md).

The shape check is not cosmetic. The browser's own number formatter refuses
anything that is not three letters, and it refuses by raising an error rather
than by printing something odd. A code like `AB` or `<script>` stored on a row
would therefore break every screen that shows that row, and it would keep
breaking them, with no working screen left to fix it from. Refusing the file is
the only moment where that is cheap.

The exponent is the number of decimal places an amount has, and it is checked
against the range ISO 4217 actually uses, which is 0 to 4. It is bounded
because it is a multiplier: an exponent nobody checked would let a hand-edited
file restore amounts a hundred million times their real size.

Each code and its exponent are then checked **together**. A pair passes if
it matches the ISO 4217 table that the app uses everywhere else, or if its
exponent is 2. `EUR` with 2 decimal places and `JPY` with none pass. `JPY`
with 3 decimal places, `EUR` with 3 and `ZZZ` with none are refused, because
no version of the app writes them.

Exponent 2 passes with any code because the app itself writes it. Before
multi-currency, every account and transaction was stored with 2 decimal
places whatever its currency, and those accounts still receive rows at 2.
Your own backup must restore, so the validator keeps that stamp. A row with
no exponent, from a file written before the exponent existed, is read as 2
decimal places and passes for the same reason.

**Duplicate identifiers within a section are not detected.** A section
carrying two entries with the same `id` creates both, and the last one wins
in the reference map, orphaning whatever the first produced. It needs a
hand-edited file, it affects only the account doing the restore, and the
validator and the writer resolve duplicates identically, so no invariant
breaks. Recorded because it is a known limit, not because it is reachable
by accident.

## Refusal messages

All nine, in the order the checks run. The order matters: each one bounds the
work the next is allowed to do, so a file is refused by the first thing wrong
with it and not necessarily by the worst.

| Cause                                      | Message                             |
| ------------------------------------------ | ----------------------------------- |
| No file chosen                             | _Select a backup file to restore._  |
| Over the upload ceiling                    | _...file is too large..._           |
| Unreadable upload                          | _...could not be read..._           |
| More separate entries than the node limit  | _...too many separate entries..._   |
| Not JSON                                   | _The file is not valid JSON._       |
| Not an object, or `formatVersion` is not 1 | _Unsupported backup format._        |
| More of one record than the table below    | _Backup too large: more than..._    |
| Fails schema or integrity                  | _Invalid or corrupted backup file._ |
| Two categories with the same name          | _...contains a duplicate category._ |

**Damaged and unsupported are deliberately different messages**, and the
distinction is worth knowing when you read one. _The file is not valid JSON_
means the file is truncated or corrupted, so re-export it. _Unsupported backup
format_ means the file is intact but came from a version this one does not
accept, so the thing to go looking for is which version wrote it.

The entry-count check runs **before** the file is parsed, which is why it can
refuse a file that would otherwise be rejected a moment later for not being a
backup at all: parsing is what the check exists to bound.

## How many rows a file may hold

A restore writes some records one at a time, so a file is refused
when it holds more of one of them than this. The message names the record and
its limit:

| Record                                                       | Most in one file |
| ------------------------------------------------------------ | ---------------- |
| Imports                                                      | 20,000           |
| Categories, tags, rules, receipts                            | 5,000 of each    |
| Statement accounts, net worth accounts, and bank connections | 1,000 of each    |
| Positions of one investment account                          | 500              |

Transactions have no limit of their own: the size of the JSON is the limit.
Nothing is erased when a file is refused.

## Related

- [Running it day to day](../operations.md#backups), for backing up the
  whole instance: the database file or dump, and the secrets that are not in
  it.
- [Split transactions](./split-transactions.md), for the sum invariant the
  validator re-checks.
