# Importing a statement, and the import history

For every member who loads bank statements. Every import is recorded, with what
it did, and can be undone in one action.

## Import a file

To import a statement, for example your bank's file for last month, follow
these steps:

1. On your bank's website, export the statement as a file. The formats are
   listed under these steps.
2. In BudgetPilot, go to **Imports** and select **New import**.
3. Select **Choose a file**, and choose the statement.
4. Select **Import statement**.
5. If BudgetPilot asks a question about the file, answer it. It
   [remembers the columns](#3-it-is-remembered-so-you-are-only-asked-once) for
   the next statement.
6. Read the [summary](#read-the-summary): how many transactions were added, and
   to which account.
7. Go to **Transactions** and
   [classify the ones with no category](./transactions.md#to-classify).

![The Import statement screen: the field to choose the file, the formats accepted and the Import statement button](../screenshots/imports/new-import-desktop.png)

These formats are accepted:

| Format               | File           |
| -------------------- | -------------- |
| CSV                  | `.csv`         |
| Excel                | `.xlsx`        |
| OFX or QFX           | `.ofx`, `.qfx` |
| QIF                  | `.qif`         |
| CAMT.053 (ISO 20022) | `.xml`         |

If your bank offers several, prefer **OFX**, **QFX** or **CAMT.053**: they
carry the account number and the currency, so there is less to answer. The
details of each format are in
[the imports reference](../reference/imports.md#accepted-files).

There are three ways a file gets read, and you only ever meet the first one
unless it fails.

### 1. It is recognised, and there is nothing to choose

BudgetPilot reads the file's header row and works out the format itself. It
recognises **Banque Populaire**, **Revolut**, **In-house format** (its own export) and a
**Generic** shape covering any file whose date, label and amount columns are
named something it already knows.

The column layouts each one expects are in
[getting started](../getting-started.md#first-steps-in-the-app), and what
Generic and Revolut accept, and still refuse, is in
[the imports reference](../reference/imports.md).

A file BudgetPilot recognises goes straight into the account that format always
uses, so there is nothing to answer here either.

One exception: if you have **two accounts using the same format**, a recognised
file cannot always say which one it is from.

If your bank prints the account number in the statement and one of your accounts
carries that number, the import goes there and you are not asked. Otherwise the
import stops and a page asks which account the statement is from. Select it and
the import carries on. Nothing is written
until you do, and picking the wrong one is undone by deleting the import from the
history.

If the statement is from an account that does not exist yet, select **New
account** on the page that asks which account it is from. See
[making a new account](#making-a-new-account).

**A statement in a currency your destination account does not hold is refused
the same way.** If your file states its currency and it does not match the
account it would otherwise go into, BudgetPilot will not relabel the amounts:
the same page opens, where only the accounts held in that currency can be
chosen. This can only happen if you hold an account in another currency
in the first place, so an ordinary all-euro setup never meets it. If you have
no account in that currency, **Create an account in** that currency is offered right there, and
creates one already set to it.

If a column seems to name several accounts, BudgetPilot can ask **Does this file
cover more than one account?** and show what the column holds. If it is something
else, select **No: import**. If the file covers several accounts, select
**Yes: don't import**, and export one file per account from your bank.

If an imported file turns out to cover **several accounts** rather than one, the import
still goes through and the summary tells you which account the rows landed in.
Splitting one statement across several accounts is not something BudgetPilot can
do yet.

### 2. It is not recognised, so you are asked which column is which

Banks name their columns however they like, and no list covers all of them. When
none of the four shapes fits, the import is not refused: the summary says the
columns were not recognised and offers **Designate the columns**.

That screen asks two things: which of your accounts this statement is from, and
which column is which.

| Row          | What it wants                             |
| ------------ | ----------------------------------------- |
| **Account**  | the account this statement is from        |
| **Date**     | the column holding the transaction's date |
| **Label**    | what the transaction says it was          |
| **Amount**   | the sum, with its sign                    |
| **Category** | optional, if your bank provides one       |

The **Account** row is at the top and is usually already filled in. See [which
account is this statement from?](#which-account-is-this-statement-from) below.
The rest of this section is about the four column rows.

A fifth row, **Currency**, appears when a column of the file seems to hold currency
codes such as `EUR`, or when the file has no header row. If the column is not one,
open the row and select **No currency column**.

The screen fills in the columns it recognises. Each filled row shows the file's
own column name and its first value, and those two are what to check. _Your
choice_ under a row means you selected that column yourself on an earlier import.

![The designation screen on a phone: an Account row at the top reading CSV import, then four rows for Date, Label, Amount and Category, each showing the file's own column name and its first value, with the banner reading all three columns are designated, 3 of 3, and the primary reading Import 3 rows](../screenshots/imports/columns-designation-mobile.png)

Tap a row and you get your own file, one card per column, each showing the
column's name and its **first three real values**. You are choosing from the
data in front of you rather than from a list of names.

![The column chooser: a card per column of the file, each with the column name and its first three values](../screenshots/imports/columns-picker-mobile.png)

**Columns you do not designate are ignored**, and that is the normal outcome. A
fifteen-column statement usually needs three of them; the screen says how many
it will ignore before you import.

Three columns are enough. **Category is optional**, and leaving it empty means
the transactions arrive uncategorised, where [categorization
rules](./rules.md) can still pick them up.

#### When the dates could be read two ways

`06/01/2026` is either 6 January or 1 June. Most statements answer the question
themselves: one row dated `24/06/2026` proves the day comes first, because there
is no twenty-fourth month, and that single row settles every other row in the
column.

When **no row** in the column settles it, BudgetPilot asks instead of guessing.
Designate the date column as usual, and the same panel stays open on one more
question, **How should these dates be read?**

![The date question on a phone: a panel headed How should these dates be read, above two cards. Day then month reads 01/06/2026 as June 1, 2026; Month then day reads the same cell as January 6, 2026. Behind the panel, the Date row reads Day or month first? Choose](../screenshots/imports/columns-date-reading-mobile.png)

To answer it:

1. Read the two cards. Each shows **the same three cells from your file**, converted
   both ways, so you are comparing your own dates rather than an example.
2. Select the card that matches your statement. The panel closes and the **Date**
   row states the reading you chose.
3. Optional: to change your answer, select the **Date** row again, then **Change the
   date order**. The question comes back with your answer marked **Current reading**.

Until you select a card, the **Date** row reads **Day or month first? Choose**.
If you import anyway, BudgetPilot imports nothing and asks you to choose first.

To change the column instead of the reading, select **Change column** at the foot
of the panel.

When BudgetPilot recognised the file by itself, there is no column to designate.
The same question then fills the screen after you select **Import statement**:
select the reading that matches your statement and the import carries on. **Back**
answers nothing and imports nothing.

Three things are worth knowing:

- **The reading applies to the whole file**, not to one row.
- **A file whose column proves both readings is refused**, and nothing is
  imported. That happens when one column mixes `24/06/2026` and `06/24/2026`, which
  no single answer can make true. When that column is one you designated
  yourself, the refusal names it, so you know which one to try instead.
- **If a date in the file proves the other order, that proof wins over your
  answer.** BudgetPilot does not import on an answer the file itself
  contradicts. The result screen then states which reading it actually used
  and quotes the date that proves it, in place of the line that would
  otherwise confirm your answer.

The full table of what settles a date order is in
[the imports reference](../reference/imports.md#how-the-day-and-month-are-told-apart).

#### When no amount has a minus sign

Some banks write every amount without a sign. BudgetPilot then cannot tell a
payment from a refund, so it asks **Money out or money in?** and shows the first
lines of the file read both ways.

![The question Money out or money in: the first lines of a card statement read both ways, and the answer for a file that mixes the two](../screenshots/imports/money-direction-desktop.png)

- Select **Money out** or **Money in** if it is true of the whole file, such as
  a card statement that lists only purchases.
- Select **Some out, some in** if the file mixes both. BudgetPilot cannot import
  it as it is: export it again with a minus sign on payments.

The answer is remembered for this format and this account, and the summary of
the next import says so. Another account with the same format is asked again.
**Change how amounts are read**, beside that line, corrects it.

#### On a wide screen

The same four rows sit on the left, and your file is drawn beside them: the
first rows of the statement, columns in the order the file writes them, with
the role you assigned printed above each column's own name. Columns you have
not designated are greyed, not hidden, so you can still see what's in them.

A wide statement scrolls sideways and says how much of it you're seeing, for
example `5 of 13 columns visible`.

The rows you see are your file's actual rows. The values inside the column
cards are picked to be _distinguishing_, so a mostly-empty column shows you its
own few values rather than three blanks. They therefore do not line up into rows. The
preview reads the file again instead of arranging those.

![The designation screen on a wide display: on the left, the account and the Date, Label, Amount and Category rows, the first three filled with the names the file gives its columns; on the right, the file preview with five statement rows, the designated columns labelled above their own name, and a counter of the columns visible out of 13](../screenshots/imports/columns-designation-desktop.png)

![The import form after a file it could not read: the message No valid transactions to import, then a Designate the columns button](../screenshots/imports/columns-offer-desktop.png)

### 3. It is remembered, so you are only asked once

Once you have designated a file's columns, BudgetPilot remembers the answer
against that file's **column names**, not its name or its date. The next
statement from the same bank imports straight through without asking.

It is keyed on the exact set of column names. A bank that **reorders** its
columns changes nothing. A bank that **adds, removes or renames** a column
makes a file BudgetPilot has not seen before, so you are asked again, once.

Memorisation is on by default. The designation screen carries only the link
to decline it, for a file you do not expect to see again: **Do not remember it**
turns it off, **Remember this correspondence** turns it back on. What
memorisation will do is stated after the import, on the result screen, not
before it.

### Forget a remembered answer

Go to **Settings > Data > Remembered columns**. Each row shows the columns it names,
when it was remembered, and how many imports have used it. **Forget** removes
it.

Forgetting removes the answer, not the history. Your imported transactions stay
exactly where they are. What you lose is the **View the columns** link on those
past imports, so you can no longer reopen them from the Imports page.

You'd forget one when a bank changes its export and the old answer now reads
the wrong columns, or when you've reached the limit on how many BudgetPilot
keeps and want the room for a new bank.

### A statement with no header row

Some exports start straight into transactions, with no titles at the top.
BudgetPilot recognises them: when the first line has a date where the other
lines have dates, it reads that line as a transaction, and the designation
screen says **no header row** next to the row count.

Check that line before you import. If the screen says **headers detected** and
your first line is a transaction, open any column and switch **First line**
from **headers** to **data**. Without it, your first
transaction is read as a title and skipped.

If the first line has a date in one date column but not in another, the import
stops and names the line. Fix that line, then choose the file again.

A file like this is designated **every time**. There are no column names to
remember it by, and its first line changes with every statement, so there is
nothing stable for BudgetPilot to recognise it by later.

The **Account** row is on this screen too. With no column names there is nothing
for BudgetPilot to remember the file by, so it asks for the account every time,
along with the columns.

## Which account is this statement from?

Your transactions are grouped by **account**. If you have a current account and
a savings account at the same bank, each one gets its own group.

This matters for one reason. The same shop, the same day, the same amount can
appear on two of your accounts, and both are real. Keeping the accounts apart is
what stops BudgetPilot mistaking one for a copy of the other.

So the designation screen asks. The **Account** row is at the top. Tap it, or
tap **Import** before choosing, and a page asks which account the statement is
from. Tap the account. If you came from **Import**, the import then carries on.

Most of the time the row is already filled in and you can leave it alone. Here
is what it can say:

| The row says                                           | What to do                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------- |
| _IBAN ···4417 read from the file_                      | Nothing. Your bank printed the account number                                   |
| _Named in the file’s account column_                   | Nothing. The statement names the account                                        |
| _Remembered, 3 imports since 15 August_                | Nothing. Files like this went here before                                       |
| _Matches the file name_                                | Check it. The name of the file looks like this account's                        |
| _Your only account_                                    | Check it. Pick or create another one if the statement is not from this account  |
| _This file doesn't name its account_                   | Pick an account. You will be asked each time                                    |
| _None of your active accounts has this account number_ | Pick an account. It will be remembered                                          |
| _The file name matches 2 of your accounts_             | Pick the right one                                                              |
| _This file contains several accounts._                 | Pick the one you want these transactions in                                     |
| _The remembered account no longer exists._             | Pick another one                                                                |
| _No accounts yet._                                     | [Create one](#making-a-new-account)                                             |
| The banner names a currency your accounts don't hold   | Pick an account in that currency, or tap **Create an account in** that currency |

Two things worth knowing:

- **What the file says wins.** If your bank prints the account number in the
  statement, BudgetPilot uses that, even if you picked something else last time.
- **BudgetPilot does not guess.** When two answers are possible it asks instead
  of choosing one. A statement filed in the wrong place is hard to spot later.

### Making a new account

1. On the designation screen, select the **Account** row.
2. Select **New account** under the list. It is there even if you have no
   accounts yet, which is where everyone starts. If the file states a currency
   none of your accounts holds, the button is **Create an account in** that
   currency.
3. Check the name, usually already filled in with your bank's, and change it to
   whatever you will recognise.
4. Select **Create and select**. The statement goes to this account.

![The page asking which account the statement is from: the existing accounts, then New account](../screenshots/imports/choose-account-desktop.png)

The name is only for you. Nobody else sees it, and you can change it later in
**Settings > Data > Accounts**.

When **Create an account in** a currency opens the sheet, it also
states the currency the account will be created in, matching your statement.
Everywhere else, a new account is created in the currency you count in, euros
unless you or your administrator chose another. For an account in another
currency, see [currencies and exchange rates](./currencies.md).

## What is refused

| The file                                                        | What you get                                                          |
| --------------------------------------------------------------- | --------------------------------------------------------------------- |
| Not a supported extension                                       | _The file must be a .csv, .xlsx, .ofx, .qfx, .qif or .xml statement._ |
| Larger than 256,000 bytes, unless your administrator changed it | _Statement too large..._                                              |
| An `.xlsx` unpacking past 8 MB                                  | _This spreadsheet unpacks to..._                                      |
| Too many rows, columns or text                                  | _This file spreads too far..._                                        |
| Empty                                                           | _The statement file is empty._                                        |
| BudgetPilot's own Excel export                                  | _This is a BudgetPilot Excel export..._                               |
| Fewer than three columns                                        | _This file has 2 columns..._                                          |

**A missing column is not in that table, on purpose.** If the file carries a
date, a label and an amount under names BudgetPilot does not know, you get
_Required column missing_ against each one it could not find, **and the offer to
designate them yourself**. That is a question, not a refusal, and it is
answered on the screen described above.

A file with fewer than three columns is the one case designating cannot repair:
there is nothing to point the three roles at.

**These reasons can also reach the designation screen**, not only the door
before it. If you're there to correct a remembered answer and the file turns
out to be over one of the size limits above, the screen names the reason
instead of falling back to a generic "no rows imported" message.

**A single row can be refused for its own date, separately from all of
this.** A date whose year falls before 1000 or after 9999 is refused on that
row alone: no supported database stores such a year faithfully, and
designating a different column cannot change what the file itself wrote. A
date more than one year after today is refused the same way. The
rest of the file still imports; it is counted among the invalid rows below.

The 8 MB limit on an `.xlsx` needs a word, because it is the only limit that is not about
the size of the file you picked. An `.xlsx` is a zip archive, so a small
file can hold a very large amount of data once opened, and the app measures
that before opening it rather than after. A statement exported from a
spreadsheet application reaches about 3 MB unpacked at the largest size the
upload limit allows, so the 8 MB ceiling is roughly twice what a real
statement needs. If a genuine export is ever refused by it, that is worth
[reporting](https://github.com/NonoHM/budgetpilot/issues), because the
number was chosen from a measurement and can be corrected by another. An
operator can also raise it, up to a point:
see [`IMPORT_XLSX_MAX_UNCOMPRESSED_MB`](../configuration.md#upload-size).

**_This file spreads too far_ often comes from one stray cell.** A cell filled
far to the right of the statement, or far below it, stretches the sheet to
reach it. Delete the stray cell, or export the sheet as CSV. The same message
answers a sheet whose cells hold more text, all together, than the 8 MB above.

Splitting a long history into several files, a year at a time, works and
costs nothing: duplicate detection is per transaction, so the overlap
between two files is recognised and imported once.

One case it does not cover, because the recognition depends on the
columns: see [Importing the same file twice](#importing-the-same-file-twice).

## Read the summary

The import reports what it did before you go anywhere.

![An import summary: the file releve-juin-2026.csv, read by the CSV profile, with a line reading "8 rows imported into CSV import" under the file name. A line above the figures reads "8 rows read from this file", then five tiles: 8 imported, 0 duplicates skipped, 0 invalid rows, €367.35 total spending, €2,524.30 total income. Below them, the period 2026-06-01 to 2026-06-24](../screenshots/imports/summary-desktop.png)

It opens with how many rows it read, then shows what became of them.

| Figure                 | What it means                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Rows read**          | Data rows found in the file. The header line is not one, and neither is a bank footer the app recognised and skipped |
| **Imported**           | New transactions created                                                                                             |
| **Duplicates skipped** | Recognised as already present, so not created again                                                                  |
| **Invalid rows**       | Rows refused, one per row. A row is refused for one reason, the first one found                                      |

**A problem with the file itself is not a row.** If a required column is missing
or a header appears twice, nothing was read at all, and the summary says so in
words above the figures rather than counting it. That is why the figures are not
presented as a sum: a file refused this way has rows and none of them were
examined, so there is nothing to subtract.

When the rows were read, imported plus duplicates plus invalid is all of them.

**Total spending** and **total income** cover what was actually imported, so
after an import that skipped everything they are both zero. That is the
quickest way to tell "nothing happened" from "nothing needed to happen".

The summary also names the account the transactions went into, so you can catch
a statement filed in the wrong place straight away.

When rows are refused, **Rows not imported** lists them with the reason. **Copy
error report** copies that list, to send to someone who can help.

## If the write itself fails

Every refusal above happens before anything is written. Separately, and very
rarely, the database can have a problem partway through writing the rows of a
file that already passed all of them. Each of the three sentences this can
show tells you something different, because how much landed changes what to
do next:

| The message says                                                                                | What to do                                                                                                            |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| _The import did not complete, and no transaction was saved. Try again._                         | Nothing landed. Import the file again                                                                                 |
| _Import of {date} stopped after N transactions. Delete it in Imports._                          | Some rows landed. Delete that import in **Imports**, then try again                                                   |
| _The import stopped: some transactions may have been saved. Check Imports before trying again._ | BudgetPilot cannot tell what landed. Check **Imports** first, so a retry does not create a second, overlapping import |

None of these are about your file: it already passed every check above.
Importing the same statement again afterwards is always safe once you've
acted on the sentence, because duplicate detection catches whatever already
landed.

## Importing the same file twice

Duplicate detection is per transaction, not per file, so importing the
same statement again, or a statement that overlaps one you already have,
creates only the rows that are new.

![Import history: two runs of the same file, each carrying a CSV import badge naming the account it went into, the first importing 5 transactions and the second reading the same 5 and skipping all of them as duplicates](../screenshots/imports/history-desktop.png)

The two rows above are the same file imported twice. The second read the
same five lines, created nothing, and recorded five duplicates.

### When the columns change, the recognition changes

A transaction is recognised by its **date, label, amount and direction**.
The label is one of the columns you designate, so the same statement read
through a **different label column**, or a different date column, produces
different transactions as far as this check is concerned, and every line
imports again.

That happens on exactly one path: correcting a memorised correspondance,
or designating by hand a file that had already been imported under an
automatic profile. BudgetPilot compares the whole run against your
previous imports before writing anything, and if the period, the number
of transactions and both totals match while no individual line is
recognised, it stops and asks. Answer **Do not import** and nothing is
written.

If two imports already in your history look like the same statement, the
**Imports** page says so at the top of the list.

## The history

**Imports** lists every run, newest first, with its date, file name,
detected profile, **the account it was filed into**, the period the file
covered, and the four counts.

- To find a run, search for its file or its account. The search appears when
  there are more than 10 runs.
- To sort the runs, select **Date** or **File** at the top of the table. On a
  phone, use the menu beside the count.
- To see more runs per page, use the menu under the list. It appears when
  there are more than 25 runs.
- When BudgetPilot warns that two imports may hold the same statement, select
  **Show only these imports** to see them side by side.

Imports made before accounts existed simply show no account, rather than a blank
one. Most of them are filled in automatically the first time BudgetPilot starts
after the update.

Raw file contents are **not stored**. What is kept is the record of the run,
not your statement.

**View** opens the transactions list filtered to that import, which is how
you check what a run actually brought in.

## Undo an import

**Delete** on a row is an undo for the whole run.

![A confirmation headed Delete the import from, followed by its date and time, listing the 5 transactions and the splits, tags, notes and receipts it deletes, and offering Keep import and Delete](../screenshots/imports/cancel-import-desktop.png)

It states how many transactions it is about to remove, and removes exactly
those: transactions you imported in other runs, or entered by hand, are
untouched. Anything you changed on an imported transaction goes with it, so
this is an undo of the import rather than a tidy-up.

## On a phone

![The import history on a phone: one card per import, with its date, its account, its file and its figures, and the New import button at the top](../screenshots/imports/history-mobile.png)

## What this screen does not do yet

Named with their issues rather than promised, so each reads as a decision:

- **No delimiter or decimal separator control.** BudgetPilot works them out
  from the file. The date order is read from the whole column, and you are
  asked only when the file cannot settle it (see
  [when the dates could be read two ways](#when-the-dates-could-be-read-two-ways)).
- **A statement whose amounts are all positive beside a debit/credit column is refused
  before this screen** ([#320](https://github.com/NonoHM/budgetpilot/issues/320)). No role
  carries a sign, so designating the amount column would import every row as income.

---

For the columns and what each count includes, see the
[imports reference](../reference/imports.md).
