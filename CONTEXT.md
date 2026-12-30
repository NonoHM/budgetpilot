# Glossary

The words this project uses for the things it handles, and what confusing them has cost.

**A glossary that lists words is a dictionary.** This one lists what happened when two things
shared a name, because that is the part a reader acts on. Every entry below is a term that was
ambiguous in the code at some point, not a term somebody thought might one day be unclear.

No implementation detail belongs here. Where a decision needs recording it goes in the commit that
made it or in [the design referential index](./docs/reference/design-referential.md); this file
holds vocabulary and nothing else.

---

## Import

A single run that read one statement file and wrote transactions. What a user deletes from
`/imports` is one import: its rows go, and their splits and tags go with them.

Two imports of one statement, minutes apart, is the ORDINARY shape of this product rather than an
edge case: it is what correcting a wrong column mapping produces. They agree on file name, profile,
period and all four counts. **The only attribute that tells them apart is the timestamp**, which is
why every control that names an import names it by that, to the second.

> **What confusing this cost.** A delete control was named « Supprimer &lt;fichier&gt; ». Both cards
> carried that name, so assistive technology could not tell them apart, and the control did not
> delete anything: it was a disclosure that revealed a second button. Filed as #380 and closed by
> naming the control after the timestamp.

## Imported count, and the stored counter

**The imported count** is how many transactions an import holds: the rows filed under its batch,
counted when a screen asks (`importedCount.ts`). Every screen that names it reads that.

**The stored counter** is `ImportBatch.importedRows`: what the write step recorded when the import
finished or stopped. A fact about that moment, kept for the backup round trip, read by no screen.

> **What confusing this cost.** The history read the counter, and the counter can say 0 over rows
> that are in the ledger: a write that dies midway can take the counter's write with it, a batch
> damaged before the write step owned its failures kept its default, and a restore copies the
> counter as exported. The history then read « Importé 0 » over transactions that spend like any
> others, and the delete confirmation once told a user an import had created none while about to
> destroy real ones (#652, #660).

## Delete, not cancel

Removing an import and its transactions. **The word is delete**, in every string a user reads and in
every catalogue key.

The route is still `?/cancel` and the redirect is still `?cancelled=1`. Those are addresses rather
than captions, and a bookmark is worth more than the consistency.

> **What confusing this cost.** The notice after a successful delete read « Import annulé », and the
> failure read « Annulation impossible ». Nothing was cancelled: an import was deleted, and every
> control on the path already said _Supprimer_. An action keeps one name through a whole flow, so a
> button that says Supprimer has to produce a message that says supprimé.

## Detected header row, and the declared one

Two different facts that used to share the name `hasHeaderRow`.

- **`detectedHeaderRow`** is what DETECTION guessed when the file was read. It lives on the payload
  the server sends to the designation screen, and `/import`'s action always sends it as `true`.
- **`hasHeaderRow`** is what the USER declared, with the switch above the column list. It lives on
  the submit and on the resolved file every component draws.

They are not interchangeable, and the type system now says so: the resolved file has no
`detectedHeaderRow` at all, so reading the guess where the declaration is meant does not compile.

> **What confusing this cost. This one ate a transaction.** The collision repost carried
> `pending.view.hasHeaderRow` where it meant the user's answer. Since the payload always says `true`,
> that hard-coded a header row back in: answering « Importer quand même » on a file the user had
> declared headerless made the server read its first line as a heading and drop it. The two reads sat
> two lines apart in one object literal. It survived the author's review and a full test suite, and
> was found by an outside reviewer, because every collision fixture in the repository kept the two
> values equal and a wrong read therefore agreed with a right one.

## Declared currency, and the account's

Two currencies an imported row can be said to be in.

- **The declared currency** is what the FILE says, read off every row: a `currency` or `Devise`
  column (where `€` and `Euro` read as EUR), or an amount column whose name ends with a currency
  code, such as N26's `Amount (EUR)` or `Montant (EUR)`. A blank cell or a missing column declares
  nothing.
- **The account's currency** is what the destination `Account` holds. Every stored row is
  denominated by it.

When the file declares nothing, the account's currency applies, by design. This application's own
export is that case: its header (`MAISON_V3_HEADER`) carries no currency column. When the file
declares one and the account holds another, the import is refused, naming both.

> **What confusing this cost.** The parse checked the declared currency against EUR and then
> forgot it, and the write denominated every row by the account. A file saying EUR, filed into a
> bank-synced USD account, stored every amount as dollars with a summary reporting success (#600).

## Sign answer, and the row's type

Two ways an imported row can be said to go one way or the other.

- **The sign answer** (`out` or `in`) is what the MEMBER says about a whole FILE whose amounts
  carry no minus sign. It is asked only when no amount in the column is negative, and it is one
  answer for every row.
- **The type** (`expense` or `income`) is what each stored ROW is. The parser decides it from the
  amount's sign, or from the sign answer when the file proves nothing.

A file that signs its amounts ignores any sign answer: the file wins, as for the date order.

- **The kept answer** (#1294) is a sign answer stored with the column correspondance and the account
  it was given for. The next unsigned statement of that correspondance, landing in that account, is
  read through it with no question, and the summary says so.

> **What confusing this cost.** Before the question existed, a file with no sign stored every row
> as income with nothing said (#1207, the gap #320 left to the mapping path). Once it existed, a
> member re-importing such a statement and answering « money out » produced rows that matched none
> of the stored ones, because the type is part of the duplicate key, so every row was stored twice.
> The answer now skips a row whose opposite is already stored, and says how many.
>
> Keying the kept answer on the correspondance alone would have cost the same kind of error a
> second way: a correspondance is a header row, and one bank can export a card account and a
> savings account under the same header row. An answer of « money out » given for the card would
> then have stored every deposit of the savings statement as money out, with no question. Found by
> the design-note contradiction pass on #1294, before any code.

## Date order answer, and the assumed order

Two values that used to share one variable on `/import`.

- **The answer** (`day-first` or `month-first`) is what the MEMBER chose for a file whose every date
  reads both ways. It is the only value posted as `dateOrder`.
- **The assumed order** is what the app falls back to when nothing was chosen (`DEFAULT_DATE_ORDER`,
  day-first). It is never shown as chosen and never posted: the file proves nothing, so the
  question is asked (#1206).

> **What confusing this cost.** `/import` held « assumed or answered » in one value,
> `retainedDateOrder`, marked day-first « Current reading » on the cards, and posted it on every press
> of Import. The server cannot tell a posted default from a choice, so one press stored a
> month-first statement day-first, every date plausible (#1207 C2c-2, reproduced on a build with
> the fix removed: `2011-03-01` stored for `01/03/2011` read as 3 January).

## Profile

The parser that read a statement: `generic`, `banque-populaire`, `revolut`, `maison`, `mapped`.

**It is a key, not a label.** The parsers dispatch on it, the fingerprint logic reads it, and it is
stored. What a user sees is a separate rendering, and `mapped` in particular has no meaning outside
the code: it names the profile that resolves its columns through a remembered correspondance rather
than through a header table.

> **What confusing this cost.** `/imports` printed the stored token verbatim, so a badge on the card
> read « MAPPED » twelve pixels above the block that explains what it means. Rendering it through a
> label also had to be measured rather than assumed: the first label was long enough to wrap the
> card's own timestamp onto two lines, and that timestamp is the one thing telling two imports apart.

## Correspondance

The stored mapping from a file's columns to the four roles, remembered per file shape so the next
statement of the same shape does not ask again. Fingerprinted over the header row.

A correspondance can be WRONG and still work: it names a column that parses and means something
else, so nothing is invalid, no count is off, and no banner appears. That is the case the whole
correction path exists for, and it is why the recap screen states two facts separately rather than
one pairing.

## Correction, and replacement

A **correction** re-imports a statement through a repaired correspondance. A **replacement** is what
the correction does to the import it was launched from: it deletes it, so the repair is one journey
rather than two.

The order is fixed by the deduplication key: correct first, delete second. The consent for the
deletion is asked in the designation footer, at the moment the user has changed the offending role
and reads how many rows will be imported.

## Collision

Two imports the application believes may be the same statement. Detected before a write by
fingerprint, and after the fact by comparing period, row count and totals.

It is stated as a possibility rather than a verdict: for an import already written the fingerprints
cannot be recomputed, so « the same statement twice » and « two statements agreeing on three
figures » are no longer distinguishable. The interface says _peut-être_ because that is what is
known.

## Account column, and the counterparty's

Two columns a statement can carry that both hold an account identifier.

- **The account column** names the HOLDER's account: the statement's own. It is the only column
  that can say which of the user's accounts a statement belongs to.
- **The counterparty's account column** names the OTHER party to each row: who was paid, or who
  paid. N26 calls it `Partner Iban`, and its legacy export `Account number`, `Kontonummer` or
  `Numéro de compte`. It says nothing about which account the statement belongs to, whatever its
  values do.

Both pass the same grammar (an IBAN or a long digit run), so only the header tells them apart, and
sometimes only the header ROW: nothing in `Numéro de compte` says whose account it is, and in
N26's export it names the other party because a `Bénéficiaire` column sits beside it.

> **What confusing this cost.** Before #702 the account column was read by its values alone. An N26
> statement whose rows all paid the holder's own savings account was filed INTO the savings account
> when the two shared a source, silently and with full confidence, and an account created from a
> one-row statement stored the counterparty's four characters as its own. An ordinary N26 statement
> paying two people was refused as a file spanning two accounts.

## Remembered account, and the correspondance

Two things an import remembers for the user, both listed and forgotten in Settings.

- **A correspondance** remembers which COLUMN holds what, keyed on a file's header shape.
- **A remembered account** remembers which ACCOUNT a statement belongs to, keyed on the account
  number the statement's own account column names, as the user answered it (#599). The key is a
  keyed hash of the whole number; the `···0185` a screen shows is a separate column and never a
  key.

The shape cannot stand in for the number: every statement of one bank shares its header row, so a
memory keyed on the shape cannot tell two accounts of that bank apart.

> **What confusing this cost.** The first account memory was keyed like a correspondance, on the
> shape (#480). Nothing in production wrote it (#696), so « Mémorisé » never appeared; and had it
> been written, it could not have told apart the two accounts of one bank, which is the one
> question #599 needed it to answer.

## Pressed

The state a control shows while a finger or a pointer is on it. Distinct from **selected**
(`aria-pressed`, `aria-checked`), which is a value and survives the release.

Pressed never survives `pointerup`, is removed without delay by `pointercancel`, and carries no
`aria-*` at all. See [the design referential index](./docs/reference/design-referential.md) for where
its timing rule lives.

## Last sync, and the last complete sync

**The last sync** is `BankConnection.lastSyncAt`: when a bank sync was last attempted, whatever
happened. The 6-hour throttle counts from it and the connection card shows it.

**The last complete sync** is `BankConnection.lastCompleteSyncAt`: the most recent sync that
fetched and wrote every account the connection fed at the time. A renewal that attaches an account
clears it, since no sync fetched that account. It is the fetch cursor: the next sync asks the bank
from it minus the overlap, never for more than the first-sync window, and for that whole window
when there is none.

> **What confusing this cost.** One column played both parts, and the throttle claim and the failure
> path both wrote it. A first sync that failed on its second account moved the next window to the
> failed attempt, so every row of that account older than the overlap was never fetched, silently
> (#763).

## Boot, and startup

**Boot** is `boot.mjs`, which runs before the server exists: it checks the data directory and runs
`prisma migrate deploy`, and its events are `budgetpilot.boot.*`. **Startup** is the server's own
first line, `sys_startup`, written once the server is up.

> **What confusing the two costs.** When boot fails there is no `sys_startup`, so searching the log
> for it reads as "the instance never started" and hides the `budgetpilot.boot.*` line that says why.

## `trace_id`, and `budgetpilot.error.id`

The same identifier, the first without dashes and the second with them. The error page shows the
second as the visitor's reference.

> **What confusing the two costs.** A search for the dashed reference in the `trace_id` field finds
> nothing, and the reverse. The tutorial needs `gsub("-"; "")` for that reason.

## Written lines, and suppressed ones

Within a minute the first 20 lines of a repeating event are written and the rest are only counted,
in one `budgetpilot.log.suppressed` line.

> **What confusing them costs.** Counting lines under-counts traffic: measured, 25 missing-page
> requests produced 20 lines and one summary of 5 in one run.

## Session, and its token

A **session** is the `Session` row: its id, its owner and its expiry. Its **token** is the secret
the browser's cookie carries, and the row stores only the token's hash. Since #249 a session
outlives its tokens: a re-authenticated change, a password change or a forced password change
replaces the token and keeps the row, and `/logout` ends the row.

> **What confusing them costs.** "Every session but mine" written as "every token hash but the one
> this request presented" revokes the caller's own session once its token has been replaced earlier
> in the same request. Measured on #249 by restoring that predicate: a password change signed its
> own owner out. The current session is `locals.user.sessionId`, never a hash of the cookie.

## Re-authentication, and access confirmation

**Re-authentication** is proving a secret again for ONE action, which commits with a new token.
**Access confirmation** is what a single-factor re-authentication leaves behind: until
`Session.accessConfirmedUntil`, that session performs the `one-factor` actions of `REAUTH_FACTORS`,
and only those, with no secret posted.

> **What confusing them costs.** Read as « this session has re-authenticated », the window would
> let a cookie copied from an unlocked browser change the password or turn two-factor off with no
> secret. Kept to its two actions, the worst it gives is signing the owner out everywhere.

## `expiresAt`, and the lifetime

A session's **`expiresAt`** is the moment it stops working: the inactivity timeout after its last
recorded use, never past its **lifetime**, which is `createdAt` plus `SESSION_TTL_DAYS` and is
derived, never stored (#221). A use moves `expiresAt` later; nothing else does, except the startup
step that applies a lowered setting by moving it earlier. The cookie lives to the end of the
lifetime as computed when it was issued, not to `expiresAt`.

> **What confusing them costs.** Until #221, `expiresAt` WAS the lifetime, and code written then
> reads it that way. Setting the cookie to `expiresAt` would make the browser drop it at the
> timeout, so the sign-in page could no longer say why the visitor was signed out; treating a moved
> `expiresAt` as a lengthened lifetime would let a session outlive `SESSION_TTL_DAYS`. And the
> design it replaced, a verdict recomputed from `lastSeenAt` and the setting in force, revived an
> ended session when the timeout was raised or the app rolled back, because nothing stored the
> moment it had ended (the contradiction passes on #221).

## Transfer pair, and the transfer nature

Two things the app calls a transfer.

- **A transfer pair** is a stored LINK between two transactions of one member, on two different
  accounts, of opposite direction and equal amount (`Transaction.transferPairId`, written on both
  legs, #1189). It says the two rows are one movement of the member's own money. The member
  confirms it; the app only proposes it. The screen calls it « Linked to <account> ».
  Across two currencies (#1455) each leg keeps its own amount, and any two non-zero amounts are a
  valid pair: the 5 % tolerance at the day's rate decides what is PROPOSED (`proposeTransferPairs`),
  never what may be LINKED (`linkRefusal`). Moving the tolerance into the link rule would refuse a
  real transfer whose bank fee ate more than 5 %, or any transfer on a day with no rate.
- **The transfer nature** is a classification of ONE transaction (`TransactionNature.transfer`),
  set by its category or by hand, which decides which bucket the row's money falls in.

Pairing changes no nature, and a transfer nature implies no pair. A pair's two legs can carry
different natures, which is the reason the link exists. Only the PAIR moves a figure: both legs
leave income, expenses, balance and savings rate, each in the period it is dated in
(`countedInIncomeAndExpense`, #212), while a row whose nature is `transfer` and that is not paired
stays counted. Per-category budget spend and the sums of a set (the /transactions band, upcoming
bills, the forecast) still count a paired leg.

> **What confusing them would cost.** An outgoing « VIR SEPA LIVRET A » matches the default rule to
> the savings category, whose nature is `transfer`, while the incoming leg on the savings account
> matches no rule and falls back by sign to `income`. Reading « transfer » off the nature, and
> dropping only that leg from the totals, overstates the balance and the savings rate by the
> transfer amount: a figure that is false and looks right (#1189, #212).

## Note, and the text of the bank

Two texts beside a transaction, in two columns.

- **The note** is what the member wrote: `Transaction.memberNote` on a row that a bank or a file
  brought, `Transaction.notes` on one typed by hand or added by the API (`source` is « manual »).
- **The text of the bank** is `Transaction.notes` on every other row. It often only repeats the label.

`isOwnRow` in `server/transactions/note.ts` is the one test that chooses the column. The API kept its first word:
its `note` is `notes` whatever the row, and its `ownNote` is the note.

> **What confusing the two would cost.** A note saved over the text of the bank loses it for good,
> since a bank rarely sends a line twice. The text of the bank read as the member's own leaves with
> its account and card numbers whole (#1939).

## Manual category, and who set it

Two things a transaction's category can say.

- **The manual category** is `Transaction.manualCategory`: a category pinned on the row over the
  file's own (`categoryId`). It reads as « the member chose it », and until #1013 it did not mean
  that: the rules engine writes the same column through the same helper.
- **Who set it** is `categorySetBy` (`domain/categorySetBy.ts`): the member, a rule, the member
  accepting a suggestion, or unknown. Unknown covers every pin written before 1.4 and any pin an
  older version changed since.

What confusing them cost: a learner reading the manual category as the member's choice learns from
the rules' own output and reinforces a wrong rule (#1009, R10). Ask `categorySetBy`, never the raw
`manualCategorySource` column, which can be stale after a rollback.

## Statement balance, starting balance, and the net worth balance

Three amounts an account's balance can mean.

- **The statement balance** is what the bank says the account held at the end of a day. The member
  states it; the bank's last synced balance only prefills it.
- **The starting balance** is what the account held before its first transaction. It is worked out
  from the first statement, never typed, so a transaction missing at that moment ends up in it.
- **The net worth balance** is the amount held by a net worth account. It is stated by hand or
  written by a sync, and no transaction moves it. For a tracked loan it is the balance the
  payments start from: the app shows **the amount left to repay**, that balance less the payments
  due since, worked out at each read and never stored (`domain/loanTracking.ts`).
- **A repayment plan** is for what has no term, a card or an overdraft. Unlike a loan it never moves
  the balance: it is a promise, and each new balance says whether it is kept
  (`domain/payoffPlan.ts`). A snapshot with a payment and no due date carries a plan.

A statement is recorded only when the starting balance plus the transactions equals it.

**A locked transaction** is one that sum counts: on an account with a recorded statement, dated from
the first day after the starting balance to the statement day. Deleting it asks to unlock
(`server/accounts/statementLock.ts`). It is not frozen: its category, nature, tags and split stay
editable, and an import can still add a row beside it.

> **What reading « locked » as « frozen » would cost.** The member would have to unlock a checked
> month to file it, while no category moves the balance the lock protects.

> **What confusing them would cost.** Before #187 the synced balance was kept only when the account
> was linked to net worth, so an account that was not linked lost the figure a statement check
> starts from. And comparing a statement with the sum of the transactions alone, without the
> starting balance, reports the money held before the first import as a difference on every account.

**An adjustment** is the transaction the app adds, when the member asks, to close a difference nobody
could explain (`Transaction.source` is `adjustment`). It is not a correction: no amount already
stored changes. It counts in every sum and list, and never as a payment made (`isAdjustment`): no
detected or declared bill, no proposed transfer. A CSV export imported again makes it an ordinary
transaction, since no import reads the source column.

> **What confusing an adjustment with a payment would cost.** Three small adjustments at three month
> ends share a label, a rhythm and an amount, so the forecast would announce a bill that does not
> exist. And once the missing payment is imported, a second adjustment would balance the account
> while counting one payment as spending twice and as income once. Nor does an adjustment of the
> opposite amount prove that its money came in: a deleted duplicate, or any deleted row, looks the
> same, so the screen shows it and the member chooses. All found by the contradiction passes on
> #187, before release.
