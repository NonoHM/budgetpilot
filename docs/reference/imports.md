# Imports: counts, profiles and deletion

For anyone checking exactly what an import reads, counts or refuses. For the
steps, see [importing a statement](../using/imports.md).

## Accepted files

| Format               | Extension      | Notes                                                                                  |
| -------------------- | -------------- | -------------------------------------------------------------------------------------- |
| CSV                  | `.csv`         | Read through the CSV profiles below                                                    |
| Excel                | `.xlsx`        | The first sheet, read like a CSV                                                       |
| OFX 1.x and 2.x, QFX | `.ofx`, `.qfx` | Bank and credit card statements. Account from `ACCTID`, currency from `CURDEF`         |
| QIF                  | `.qif`         | Cash sections only. Investment (`!Type:Invst`) files are refused                       |
| CAMT.053             | `.xml`         | ISO 20022 end-of-day statement, any version. Account from the IBAN, currency per entry |

**The content decides, not the extension.** A file whose content is another
format than its name claims is refused. A file holding several accounts is
refused in OFX, QIF and CAMT.053.

**OFX, QFX, QIF and CAMT.053 are read as a Generic table**: a date, a label and
an amount per row, plus the account and the currency when the file states them.
Everything below about dates, amounts, currency, duplicates and the account
applies to them too.

| Format   | Date                                 | Label                                          | Skipped                                            |
| -------- | ------------------------------------ | ---------------------------------------------- | -------------------------------------------------- |
| OFX, QFX | `DTPOSTED`                           | `NAME` and `MEMO`                              | Nothing                                            |
| QIF      | `D`, order decided like a CSV column | `P` (payee) and `M` (memo)                     | Split lines and category lists. Their total is `T` |
| CAMT.053 | Booking date, or value date          | Counterparty and remittance, or `AddtlNtryInf` | Entries not booked (`PDNG`, `INFO`, `FUTR`)        |

An OFX transaction in a `CURRENCY` block is read in that currency. A text that
is not valid UTF-8 is read as Windows-1252.

**For CSV and XLSX, the format is detected, not chosen.** There is no profile
selector: the header row decides, on every import, and these are the shapes it
recognises.

| Format           | What it reads                                                        |
| ---------------- | -------------------------------------------------------------------- |
| Banque Populaire | Their statement export                                               |
| Revolut          | Their statement export, French or English                            |
| In-house format  | BudgetPilot's own CSV export. The import screen lists it as **Home** |
| Generic          | Any file carrying a date, a label and an amount                      |

Generic is the fallback, so a file that matches none of the three named
formats is read as Generic rather than refused for not being one of them. One
file is refused by its titles: BudgetPilot's own Excel export, also when saved
again as CSV. Read as Generic, it would add most of its transactions a second
time.

The column layouts are in
[getting started](../getting-started.md#first-steps-in-the-app), which also
covers the two header shapes the **In-house format** accepts, old and current.

## What Generic recognises

Generic needs three columns: a **date**, a **label** and an **amount**. It
finds them by name, so the file does not have to use BudgetPilot's own
spelling. A **category** column is used when present and is optional.

| Role   | Column names recognised                                            |
| ------ | ------------------------------------------------------------------ |
| Date   | `date`, `dateOp`, `Started Date`, `Booking Date`, `Date operation` |
| Label  | `label`, `libelle`, `Description`, `Partner Name`                  |
| Amount | `amount`, `montant`, `Amount (EUR)`                                |

Case, surrounding spaces, and accents do not matter: `Libellé`, `libelle`, and
`LIBELLE` all fill the label role.

If **two** columns claim the same role, the file is refused and the message
names both. BudgetPilot does not pick one, because picking silently decides
which column holds your money.

### Accepted date formats

| Written as   | Example      | Read as    |
| ------------ | ------------ | ---------- |
| `YYYY-MM-DD` | `2026-01-15` | 15 January |
| `DD/MM/YYYY` | `15/01/2026` | 15 January |
| `DD.MM.YYYY` | `15.01.2026` | 15 January |
| `DD-MM-YYYY` | `15-01-2026` | 15 January |

A time after the date is ignored, so `2026-01-15 10:30:00` reads as 15 January.

### How the day and month are told apart

`15/01/2026` can only be 15 January, because there is no fifteenth month.
`06/01/2026` is either 6 January or 1 June, and nothing inside the cell says
which.

BudgetPilot decides by reading the **whole column**, not the cell:

| What the column contains                                       | How the file is read |
| -------------------------------------------------------------- | -------------------- |
| A value above 12 in the first position, such as `24/06/2026`   | Day first.           |
| A value above 12 in the second position, such as `06/24/2026`  | Month first.         |
| Only `YYYY-MM-DD` values                                       | Both readings agree. |
| Every value at or below 12 in both positions                   | You are asked.       |
| Values proving both, such as `24/06/2026` **and** `06/24/2026` | The file is refused. |

A single value above 12 settles the whole column, so one unambiguous row is
enough to read every other row correctly. Where a file has several date
columns, a proof found in one settles the others, because a bank writes every
date in a statement the same way.

You are asked only in the fourth case, whether the file was recognised
automatically or you [designated its
columns](../using/imports.md#when-the-dates-could-be-read-two-ways).

**If you are not asked, the file answered for itself.** The reading each import
applied is recorded against the import, though it is not yet shown to you.

Anything else is refused per row, and the message shows the value it read
beside the forms it accepts.

**Any column it does not recognise is ignored**, and the rest of the file
imports. Ignoring is not the same as understanding: the column's values are
not read, not stored, and not shown. Giving those columns a meaning is what
the [column designation screen](../using/imports.md#2-it-is-not-recognised-so-you-are-asked-which-column-is-which)
does: it asks you which column holds the date, the label and the amount, and
remembers the answer for the next file with the same columns.

### Currency

Each account has one currency. A statement imports into an account in the
currency the statement uses, and its amounts are never converted.

If your file has a **`currency`** or **`devise`** column, or an amount header such
as `Amount (USD)`, BudgetPilot reads it. Any ISO 4217 currency imports. A row in
a currency other than the account's is refused, and the refusal names the
currency it found so that you can import the file into an account in that
currency. A row left blank in that column counts as no declaration and imports
in the account's currency.

A column under another name, such as `Ccy`, is not read on its own. When every
value in it is a currency code and a row without a declared currency holds a
code other than the account's, BudgetPilot asks which column is the currency
before it imports anything.

**If your file names no currency, its amounts are read in the account's
currency.** Nothing in the file can confirm that, so check that you chose the
right account.

Amounts are read with the number of decimals the currency has: none for the yen
(`1200`), two for the euro (`12,30`), three for the Kuwaiti dinar (`0,750`). A
row with more decimals than its currency has is refused as an invalid amount.

In a currency with three decimals or more, an amount such as `1,250` can mean
1.250 or 1250. BudgetPilot reads it as decimals only when another amount in the
same column settles which character marks the decimals, such as `0,750`,
`1250,500` or `12,5`. Otherwise the row is refused with an unclear amount, rather
than imported with a value a thousand times too large or too small. Beside
`0,750`, the comma marks decimals, so `2.500` is refused too. OFX and CAMT files
write plain decimals and are never ambiguous; a QIF file follows the rule above.

The **Banque Populaire** format and the **In-house format** carry no currency column at all, so
files read through them always take the account's currency.

### When Generic refuses

**A column it needs is missing.** If no column matches the date, label or
amount role, there is nothing to build a transaction from. The refusal is
`missing-required-column`, named once per role it could not find, and it is
**the one refusal that comes with an offer rather than a full stop**: the
summary proposes designating the columns yourself, and the
[designation screen](../using/imports.md#2-it-is-not-recognised-so-you-are-asked-which-column-is-which)
shows each of your file's columns with its first three real values so you can
say which is which. Answer it once and the answer is remembered for every later
file with the same columns.

The refusal still stands on its own for a reader arriving from the invalid rows
table, which is why it is listed here rather than replaced by the offer.

**Two columns claim the same role.** A file carrying both `Date` and `dateOp`
is refused, naming both, rather than one being chosen for you.

This is the honest side of a trade, and it costs something real: **a file with
two date-ish columns refuses where a guess would have imported it.** The guess
is what we are refusing to make. Which of two date columns your transaction
should be dated by is a question about your bank's file, not one this
application can answer by looking at the names, and getting it wrong dates
your money to the wrong day silently. This is exactly the moment the
[column designation screen](../using/imports.md#2-it-is-not-recognised-so-you-are-asked-which-column-is-which)
asks you to pick, showing each candidate column with its first three real
values so the choice is made against the data rather than against the names.

**The file declares more columns than we will render.** A file may carry up to **512**
columns. That is far more than any bank or accounting package emits: a bank statement
carries around fifteen, an accounting export around forty.

The limit is not there because a wide file is slow to read. It is not: the widest file
the size limit allows takes about 37 milliseconds to parse. It is there because of the
screen that lets you say which column is which, which draws one card per column and
shows three real values in each. Without a limit, a single small file could ask that
screen for tens of thousands of cards.

An operator running their own instance can change it with the `CSV_MAX_COLUMNS`
environment variable, up to a hard maximum of 4096. A value above that is refused at
startup rather than quietly reduced, so the limit you set is the limit that runs.

**The amounts have no sign and a separate column says debit or credit.** Some
banks write every amount as a positive number and put the direction in its own
column, so a statement reads `24,90` with a `D` beside it. BudgetPilot takes the
direction from the sign of the amount, so a file like that would import as pure
income: your spending would read zero. It is refused instead, naming the column
that holds the direction.

The check is deliberately narrow, and here is exactly when it applies: every
amount in the file is positive or zero, another column's values are all drawn
from a short list of direction markers (`D`, `C`, `DB`, `CR`, `DR`, `debit`,
`credit`, `W`), and that column carries at least two different markers. A file
that signs its own amounts is never affected, even when it also carries such a
column: the sign wins. A column that reads `D` on every row is a constant rather
than a direction, so it changes nothing either.

What this cannot see, stated plainly: a file whose amounts are all positive with
no direction column at all is indistinguishable from a genuine income-only
statement, and it imports as one. So does a file whose direction column uses
words this list does not carry. There is nothing in the file to tell those apart,
and widening the list to guess would start refusing statements that import
correctly today.

The [column designation screen](../using/imports.md#2-it-is-not-recognised-so-you-are-asked-which-column-is-which)
closes the naming half of this, by asking rather than guessing. **It does not
close the sign half.** The role set is closed at four (date, label, amount,
category) and none of them carries a direction, so a statement whose amounts are
magnitudes beside a separate debit/credit column is refused before the screen
opens rather than designated through it. That is #320's decision and it stands.

A statement whose date column reads `08/01/2026` is a different problem, solved
elsewhere: the date order is read from the whole column, and you are asked when
nothing in the file settles it. See
[how the day and month are told apart](#how-the-day-and-month-are-told-apart).

## What Revolut accepts

The ten column export, with the columns named in **either French or English**, in
any order. A statement downloaded from an English locale account reads
`Started Date`, `Description`, `Amount`, `Currency`, `State`; a French one reads
`Date de début`, `Description`, `Montant`, `Devise`, `État`. Both import.

A row is imported only when its **State** reads `TERMINÉ` or `COMPLETED`. A
pending or reverted row is refused, and the refusal names the state it found.

### Revolut fees

Revolut writes a fee in its own column, and the file doesn't say whether the
amount already contains it. The import works it out for each row from the
**Balance** column, by comparing the row's balance with the previous one for the
same product and currency.

| What the balance shows          | What is imported                                          |
| ------------------------------- | --------------------------------------------------------- |
| The fee is on top of the amount | The amount, plus a second transaction named `Bank fee`    |
| The fee is inside the amount    | The amount alone                                          |
| Nothing either way              | The amount alone, with the fee in the transaction's notes |

The next row has to agree as well: its balance must follow from this one. The
notes of the second transaction name the operation that the fee belongs to. Its
name follows the language of the import (`Frais bancaires` in French), and the
same statement imported again in another language adds nothing. A row
whose amount is zero gives the fee alone when the balance shows that the fee was
taken. Otherwise it's refused as a zero amount.

A Revolut file that opens through columns you chose earlier imports the amounts
alone.

If you imported a Revolut statement before fees were added, import the same file
again. Only the missing fees are created. If you already entered those fees by
hand, delete your own entries first, because the import can't match them.

### Revolut rows this still refuses

**A row in another currency than the account's.** Each Revolut row names its
currency. A row in another currency is refused and names it, so that you can
import the same file into an account in that currency, as described under
[Currency](#currency). Generic gives the same answer for the same reason.

**Revolut's nine column export.** A semicolon separated variant with separate
debit and credit columns exists in some regions. It is a different format rather
than a reordering, and reading it needs a rule about which column is negative.

## The four counts

| Count              | Meaning                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------- |
| Rows read          | Data rows found in the file. Excludes the header line and any bank footer the app skipped |
| Imported           | New transactions created                                                                  |
| Duplicates skipped | Already present, so not created again                                                     |
| Invalid rows       | Rows refused, at most one refusal per row                                                 |

**The identity is conditional, and the condition is the interesting half:**

`rows read = imported + duplicates skipped + invalid rows`, **when the rows were
read at all** and each row gives one transaction. Transactions [you deleted](#a-transaction-you-deleted) have a line of
their own on the result; the history counts them with the duplicates. A Revolut row with a
[fee on top](#revolut-fees) gives two, so imported and duplicates skipped can add
up to more than the rows read.

A refusal about the FILE or its HEADER is not a row and is not counted as one.
A missing required column, a header appearing twice, a file over the row or
column cap: in each case the rows are counted, because the file has them, and
none of them is classified, because the parser never examined one. The summary
states those refusals in words above the figures, so a reader is never handed
four boxes that look like an equation and are not.

This is why the summary does not tile the rows read beside the other three. The
identity above is real and worth relying on inside the parser, and it is not a
property of the screen.

**Total spending** and **total income** on the summary cover the **imported**
rows only, so a run that skipped everything reports zero for both.

## Duplicate detection

Per **transaction**, not per file. The comparison is over the transaction's
**date, label, amount and direction**, over **which account it was filed
into**, over the **currency** the amount is in, and over an ordinal that
separates genuine repeats of the same payment on the same day. Importing the
same statement twice creates nothing the second time, and importing an
overlapping statement creates only the rows that are new. Verified: the same
five-row file imported twice reported 5 read / 5 imported / 0 duplicates, then
5 read / 0 imported / 5 duplicates.

**Two transactions filed into different accounts are never compared**, and
that is deliberate: the same payment can genuinely appear in two accounts, and
treating those as one would drop a real transaction with nothing to report it.
That is why the account a statement belongs to is a question you answer rather
than something the application decides for you: it is the perimeter the
comparison runs inside.

**The CSV export is the exception**, because each of its lines says which source
its transaction came from. It is read back as an **In-house format** file, and a
line is matched with a stored transaction of the same source that has the same
date, label, amount, direction and currency. One stored transaction matches one
line, and a matched line is counted as a duplicate. Two identical lines in one
file are refused with a reason
([#322](https://github.com/NonoHM/budgetpilot/issues/322)). A bank statement is
never compared this way.

Where the match is looked for depends on the `compte` column:

| The export                                                                         | A line is matched | A new line goes to |
| ---------------------------------------------------------------------------------- | ----------------- | ------------------ |
| Names one account, which you still have                                            | in that account   | that account       |
| Names one account renamed, deleted or archived since, or a name two accounts share | in any account    | your CSV account   |
| Names none, because its rows come from several                                     | in any account    | your CSV account   |

Use **Settings > Data > Backup and restore** rather than the CSV export
when what you want is a copy you can restore.

**The label is a column you designate, so changing which column feeds it
changes every comparison.** Re-reading a statement through a different label
column, or a different date column, produces rows this check treats as new,
and it would import the whole statement a second time. That is checked
separately, before anything is written: a run whose period, transaction count
and both totals match an earlier import, while not one of its lines is
recognised, is refused until confirmed. The check does not fire when any line
IS recognised, because the per-transaction comparison already handles that
run.

Not covered: a re-reading that also changes **which rows are valid**, since
the transaction count then differs and the two runs no longer match. A Revolut
statement imported before its [fees](#revolut-fees) were added still matches,
because the comparison also runs without them. The
**Imports** page carries a retroactive version of the same comparison for
imports made before this check existed.

**The file's name does not matter.** Downloading your statement a second time,
so it lands as `releve (1).csv`, and importing that changes nothing: it is the
same statement and it is recognised as such. Two transactions that are
genuinely distinct still both import, even when they share a date, a label and
an amount, as long as something else about them differs.

## The account a statement belongs to

Every import goes into an **account**, and every account is one you can see and
rename under **Settings > Data > Accounts**. Duplicate detection runs inside one account
at a time, so two statements from two accounts at the same bank are no longer
read as repeats of each other.

There is no destination field on the upload form. A file BudgetPilot recognises
is filed by its format. A file it does not recognise is filed into the account
you pick on the designation screen, in a row above the four column rows.

### How the account is worked out

Three sources of an answer, in this order. The first that answers, wins.

| Rank | What it reads                               | What the screen does                  |
| ---- | ------------------------------------------- | ------------------------------------- |
| 1    | An account identifier in the file itself    | States the account, with the fragment |
| 2    | The `compte` column of a BudgetPilot export | States the account, by its name       |
| 3    | What was remembered for this file's shape   | Proposes one, or asks between several |

**The file always beats the memory.** A memory records what happened last time,
including the time the wrong account was picked. An identifier printed in the
file is a fact about the file. So rank 1 answers before the memory is consulted.

**Rank 1 needs proof, not a resemblance.** The identifier has to be an IBAN
whose checksum verifies, or a run of eight digits or more, in a column where
every row carries the same value. Only the last four characters are kept, and
only those are ever shown or stored.

**Rank 2 needs the name to be unambiguous, not merely present.** A name
matching none of your accounts decides nothing, and neither does a name that
happens to match more than one: taking either would risk filing a statement
into an account it never came from, so it falls through exactly as if the
file had named nothing.

**A file naming several accounts is refused before the memory is read at all.**
A statement that mixes two accounts cannot belong to one, and a memory saying it
does must not be allowed to override the file.

**Rank 3 fills in nothing when two accounts match.** Both are offered and
neither is chosen. A guess that is right most of the time still misfiles
statements, and leaves no trace that a guess was made.

### What is remembered

The account a file shape went into, keyed on the file's **column names** in
sorted order. A bank that **reorders** its columns changes nothing, because the
names are sorted before they are hashed.

A bank that **adds or removes** a column does change it: the set of names is
different, so the digest is different and the shape reads as one never seen
before. You are asked once more, and the new shape is remembered beside the
old one.

Two situations are told apart on screen: a shape never seen before says so, and
a shape whose accounts have all since been deleted or archived says the
remembered account no longer exists.

### Creating an account during an import

The picker offers **New account** in every state, including when you have
none. It opens a one-field sheet, pre-filled from what the file said: the
bank's name when the format is recognised, plus the identifier fragment when
the file carries one.

The name is yours and appears only in BudgetPilot. Two accounts may not share a
name, and **two accounts may not share an identifier fragment**. Without that
second rule rank 1 would find two accounts holding one fragment and would have
to guess, which is the one thing it exists not to do.

Nothing else about the account is settable from that sheet. The format, the
identifier fragment, the net worth link and the archived flag are set by the
application or from **Settings > Data > Accounts**. A request that posts them anyway
sets nothing, because the endpoint reads the one field the form owns and never
looks at the rest of the body.

### Refusals

| Situation                                            | What you get                                 |
| ---------------------------------------------------- | -------------------------------------------- |
| The primary pressed with no account chosen           | The row is revealed, scrolled to and focused |
| A recognised file, and two accounts share its format | The summary asks which. See the note below   |
| The chosen account has since been archived           | Refused, choose another                      |
| The file names several accounts                      | Choose the one this statement belongs to     |
| A recognised file names several accounts             | Imported into one, and the summary says so   |

**Two accounts of one format: the file is read first, and only then are you
asked.**

The statement's own account column decides when it can. If the file names an
account number and exactly one of your accounts of that format carries those
last four characters, the import goes there with no question. The check is
against the accounts of **that format only**: an account of another bank holding
the same four characters never wins it, because fragments are unique across your
accounts without being unique within one format.

Otherwise the import stops before anything is written and a page opens with the
accounts it could be. Choosing one completes the same run.

A remembered account does **not** decide here. The memory is written by the
designation screen, where it fills in a control you can see and change; on this
path there is no such control, so a memorised mistake would repeat with nothing
on screen saying so.

**A recognised file naming several accounts is imported, and the summary says
so.** A statement whose account column differs from row to row spans more than
one account, and every row still lands in the single account the format resolves
to. It is not refused, because refusing would stop an import that works today;
what you get instead is a notice on the summary naming the account the rows went
into. Splitting such a statement across the accounts it names is
[#485](https://github.com/NonoHM/budgetpilot/issues/485) and is not implemented.

An account reference posted by a browser is treated as a claim rather than a
fact: it is resolved against your own accounts, and one that does not resolve
is refused as not found, whether it belongs to nobody or to somebody else.

### Archiving

Archiving an account stops it being offered as an import destination and keeps
every transaction it already holds. It can be reactivated from the same place.
An archived account still counts against the two name rules above, so its name
and its fragment are not free for reuse until it is deleted.

## The history

Newest first, or sorted by date or file. Columns: date, file (with the profile, the
period covered and the account), and the four counts, plus **View** and **Delete**.

**Raw file contents are not stored.** The record of the run is kept; the
statement is not.

**View** opens `/transactions?importBatch=<id>`, the list filtered to that
run.

## A transaction you deleted

**It stays deleted.** Importing the same file, or the next sync, leaves it out. The result says how many
were left out, and **Bring back** lets them in again: import the file once more, or wait for the next sync.
A sync reads the last days only, so for an older bank transaction nothing is left out and nothing can be
brought back.

It comes back as the bank or the file gives it, without your note, parts or receipts.

The app keeps a hash of what identifies the transaction, and its day, not its label or its amount. Someone
who holds your backup can still check a guess against it. That lasts as long as the account, and a backup
carries it.

When you correct an import by choosing its columns again, a transaction left out can make the new import
smaller than the one it corrects. Both are then kept, and the screen says so.

It can still come back:

- deleted before the version that brought this;
- with a whole import: [deleting one](#deleting-an-import) is how you import its file again;
- from another source: a file for what the bank synced, or the reverse, or your own export for a
  transaction that came from a bank;
- with another date, label or amount, because you choose other columns or the bank changed it;
- into another account, or after the account was deleted.

A second payment that is the same in every field can be left out in place of the one you deleted, when a
later file holds it alone. **Bring back** adds it.

## Deleting an import

Deletes the transactions that run created, and only those. The confirmation
states the count first and says the action is irreversible.

Transactions from other runs and transactions entered by hand are not
touched. Edits made to an imported transaction go with it, since the
transaction itself is removed.

## Related

- [The transactions screen](../using/transactions.md), where an imported
  transaction is edited, categorised or split.
- [Categorization rules](./rules.md), which run on import so a file arrives
  already sorted.
