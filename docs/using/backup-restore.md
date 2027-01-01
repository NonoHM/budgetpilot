# Exporting and restoring your data

A button in **Settings** downloads everything in your account as one file,
and another button puts it back. To find them, open the account menu, select
**Settings**, then the **Data** tab. Both are in the **Backup and restore**
section. For a list of transactions to open in a spreadsheet, use
[the export](./transactions.md#export) instead.

![The Backup and restore section of Settings: "Backup" with its Download button, and "Restore a backup" behind a Show options disclosure](../screenshots/backup/section-desktop.png)

This is the user-facing half. Backing up the whole instance is a different
job: every account, the database file, and the secrets. It belongs to whoever
runs the server: see [running it day to day](../operations.md#backups).

## Download a backup

1. In **Settings**, open the **Data** tab.
2. Beside **Backup**, select **Download**.
3. Keep the file somewhere other than the machine BudgetPilot runs on.

The file is named for the day you took it, such as
`budgetpilot-backup-2026-08-10.json`. It is a `.zip` once you have
[receipts](#receipts).

It holds:

- your accounts, categories, category types, transactions with their notes, tags, splits and
  receipts, your imports, and how you said their columns are read;
- your budgets, rules, savings goals and declared recurring payments;
- your net worth accounts, their history and their investment positions, and your bank connections;
- your base currency and the exchange rates you typed;
- your name and date of birth, the layout of your dashboard, your PDF style, and which alerts you
  want.

It does **not** hold your password, your two-factor secret, your recovery
codes, your sessions, your access tokens, or the addresses your alerts are sent to. Your theme and
your language stay in the browser, and the accounts remembered from your files stay on the instance. Verified on a real export: none of those appear in
the file. So the export cannot be used to sign in as you, and restoring it
somewhere else does not carry your password with it.

Each amount in the file records its currency and its number of decimals, so
an account in another currency comes back in that currency.

A restore also sets the base currency of the account you restore into. A file from
an older version that names none normally leaves it as it is: check it under **Settings** >
**Preferences** > **Language and currency**.

The rates of the European Central Bank are not in the file: the instance fetches them again. See
[currencies](./currencies.md).

**An older backup still restores.** A file exported before amounts carried a
currency restores every amount as euros, which is what it was. Nothing to do
on your side.

**A newer backup does not restore on an older version.** A file made with version 1.7 is refused by
version 1.6.

Nothing is sent anywhere. The file is produced by your own instance and
downloaded straight to your machine.

## Restore

**Restore a backup** is behind a disclosure, and the first thing it shows is
what it is going to do:

![The restore form open, showing a red warning reading "Warning: restoring fully replaces your current data. This action is irreversible.", a file chooser, and a Restore button](../screenshots/backup/restore-open-desktop.png)

To restore a backup, follow these steps:

1. In **Settings**, open the **Data** tab.
2. Beside **Restore a backup**, select **Show options**.
3. Select **Choose a file**, and choose the backup.
4. Select **Restore**.
5. Read what will be replaced, and enter your password, with a code if you use
   two-factor authentication.
6. Select **Restore** again to confirm.

**It replaces, it does not merge.** Everything currently in your account is
deleted and rebuilt from the file. A transaction you entered after taking
the backup is gone. There is no undo, and confirming asks you a second time
before it happens.

That makes it the right tool for two things and the wrong tool for a third:

| Want to                                   | Use restore? |
| ----------------------------------------- | ------------ |
| Move your data to a fresh instance        | yes          |
| Roll your account back to a known state   | yes          |
| Merge two accounts, or add a few old rows | **no**       |

Only your own account is touched. Other accounts on the same instance are
not affected, and neither is your password or your two-factor setup.

## Receipts

With at least one [receipt](./receipts.md), the export is a `.zip`. It holds
`budgetpilot-backup.json`, which is the usual file, and a `receipts` folder
with every receipt, named after its date and its own name. You can open that
folder without the app.

Restore the `.zip` as it is. Your data comes back first, then the receipts one
by one, with a count of how many are done. If it stops partway, because the
page was closed or the connection dropped, **Settings** says how many receipts
are missing their file: select **Choose the backup** and choose the same
`.zip`. It sends only what is missing, and changes nothing else.

If that backup is lost, select **View the transactions** there: the list shows
the ones concerned, and you can delete the receipts that have no file. Those
that aren't linked yet are on the **Receipts** page.

Restoring the `.json` alone brings back the list of receipts without their
files. Restoring an older backup that lists no receipts deletes the ones you
have now, like the rest of your data.

## Only restore a file you exported yourself

A backup is **input the app trusts**. It is checked for shape: the format
version, the required sections, the field types, and that the parts of a
split add up to their parent. It is not otherwise treated as hostile, and it
becomes your data wholesale.

Concretely, a file that someone else edited can put figures in your account
that no screen in the app would ever have produced. The sum check exists
because a hand-edited file could once carry a split part whose sign opposed
its parent, inventing money in every per-category total from then on.

So the rule is short: **restore files you produced from your own instance.**
Treat a backup someone sends you the way you would treat a spreadsheet macro
from a stranger.

## What is refused

| The file                                                                | What you get                             |
| ----------------------------------------------------------------------- | ---------------------------------------- |
| Damaged, or not JSON at all                                             | _The file is not valid JSON._            |
| From a newer format version                                             | _Unsupported backup format._             |
| Missing a section, or a bad field                                       | _Invalid or corrupted backup file._      |
| Holding two categories of one name                                      | _...contains a duplicate category._      |
| Holding an invalid currency code                                        | _Invalid or corrupted backup file._      |
| Larger than 20 MB, receipts aside, unless your administrator changed it | _...file is too large..._                |
| Holding over 2 million entries                                          | _...too many separate entries..._        |
| A `.zip` that holds no backup                                           | _This file is not a BudgetPilot backup._ |
| Nothing chosen                                                          | _Select a backup file to restore._       |

The first two look similar and mean opposite things. _Not valid JSON_ means the
file is damaged, so export a fresh one. _Unsupported backup format_ means the
file is fine but was written by a version this one cannot read, so the question
is which version wrote it.

A refusal changes nothing. Your data is only touched once the file has
passed every check.

---

For what each section of the file contains, what the validator checks and
what it does not, see the
[backup reference](../reference/backup-restore.md). For backing up the whole
instance rather than one account, see
[running it day to day](../operations.md#backups).
