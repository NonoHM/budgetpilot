# Using BudgetPilot

How to do things in the app once it is running. If you are still installing
it, go to [getting started](../getting-started.md) first.

- **[Install the app](./install-app.md)**: an icon on your phone or computer,
  and a shortcut to add a transaction.
- **[The dashboard](./dashboard.md)**: the first screen, its period
  selector, and the two cards that look ahead instead of back.
- **[Budgets](./budgets.md)**: a monthly limit per category, the three
  states a budget can be in, filling them from your history, and carrying what
  you did not spend.
- **[Reports](./reports.md)**: where the money went over a period, the
  charts, and the flows behind the projection.
- **[Alerts](./alerts.md)**: what the bell counts, the five alerts, and the
  amounts two of them start from.
- **[Importing a statement](./imports.md)**: the file formats, the summary
  an import reports, which account it goes into, the history it records, and
  how to undo one.
- **[Currencies and exchange rates](./currencies.md)**: your base currency,
  accounts in other currencies, and checking or typing a rate.
- **[Upcoming bills](./upcoming-bills.md)**: what is due, worked out from
  your own history, adding a recurring payment, and correcting what the app
  got wrong.
- **[Categories](./categories.md)**: the fourteen you start with, what
  nature is for, and what deleting one does to its transactions.
- **[Categorization rules](./rules.md)**: the ones that ship, writing your
  own, letting the app write one from a correction, and the preview.
- **[Cash-flow forecast](./cash-flow-forecast.md)**: what feeds the
  projection, where its starting balance comes from, and what its two empty
  states mean.
- **[Savings goals](./savings-goals.md)**: the two tracking modes, and
  what a deadline turns a target into.
- **[Net worth](./net-worth.md)**: accounts and balances over time, the
  two views, and savings goals.
- **[The transactions screen](./transactions.md)**: search, filters,
  editing a transaction, and what the CSV export contains.
- **[Tags](./tags.md)**: labelling transactions across categories, tagging
  many at once, and the limits.
- **[Receipts](./receipts.md)**: attaching a photo or a PDF to a
  transaction, the limits, and what is removed from a photo.
- **[Splitting a transaction](./split-transactions.md)**: one payment,
  several categories, and how to change or remove a split.
- **[Two-factor authentication](./two-factor.md)**: turning it on, saving the
  recovery codes, and what a lost phone costs you.
- **[Exporting and restoring your data](./backup-restore.md)**: the
  export, what restoring replaces, and which files are safe to restore.
- **[Your account and settings](./account.md)**: the three tabs of
  Settings: language, currency and theme, security, and your data.
- **[Use your account from a script](./api-access.md)**: creating an access
  token, and examples to paste to fill a spreadsheet, add an expense or feed Home Assistant.
- **[The admin panel](./admin.md)**: for administrators only, covering the
  user table, password resets, and single-use invitation links.
- **[What the security log records about you](./security-logging.md)**: what
  goes in, what never does, and how long it is kept.

For the exact rules and limits rather than the steps, see
[reference](../reference/README.md). For why a split row shows two amounts
under a category filter, see [explanation](../explanation/README.md).

These pages describe the app, not the install. Anything about Docker,
environment variables, backups or upgrades is in the pages listed in
[the documentation index](../README.md).

**[Bank sync](../bank-sync.md) has no page here on purpose.** It is gated on
setup an operator does first, and does not exist in the app until that is
done, so it is documented once on its own page rather than split across two.

## How these pages are written

Every number, label and limit here was read out of the code before it was
written down, never recalled. That sounds like a small thing and is not:
documentation is exactly where recall feels sufficient, because the person
writing it has just built the feature and is sure they know it.

The first draft of these three pages had three facts wrong that way. The
type filter was listed as four permanent tabs when the fourth only appears
while something is waiting for a category. The nature list was five values
when it is seven. And regex search was described as ignoring accents, which
the contains search does and the regex one does not.

None of those would have been caught by a proofread, because all three read
perfectly well. So: if a sentence here states a number, a label, a cap or a
behaviour, check it against the code before changing it, and check it again
before trusting it.
