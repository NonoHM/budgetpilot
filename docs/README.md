# BudgetPilot documentation

## Install it

- **[Getting started](./getting-started.md)**: install and first login, with
  or without Docker. Start here.
- **[Configuration](./configuration.md)**: what to change, and how to reach
  the app from another machine.
- **[Configuration reference](./configuration-reference.md)**: every setting,
  its default and the values it accepts.
- **[Reverse proxy](./reverse-proxy.md)**: optional Caddy overlay for a real
  domain with automatic HTTPS.
- **[Ban an address after failed sign-ins](./ban-failed-sign-ins.md)**: fail2ban
  or CrowdSec reading the Caddy access log.
- **[PostgreSQL or MySQL](./database-providers.md)**: optional, for installs
  that already run a database server. SQLite is the default and needs no
  setup.
- **[Running it day to day](./operations.md)**: updating, backups, moving
  machines, uninstalling.
- **[Logs](./logging.md)**: what the server writes, where it goes, how long it
  is kept, and every event with its fields.
- **[Your first look at the logs](./logging-tutorial.md)**: a guided first
  reading of the log, ending at the line behind an error page's reference.
- **[Read, filter and check the log](./logging-howto.md)**: reading it, `jq`
  recipes, the size bound, the log level and the hash-chain check.
- **[Send the log to a collector](./logging-collectors.md)**: tested recipes
  for OpenTelemetry, Vector, Fluent Bit and Alloy with Loki, and the field
  mapping to ECS and OCSF.
- **[Bank sync](./bank-sync.md)**: the optional automatic PSD2 connection.
- **[Troubleshooting](./troubleshooting.md)**: when something's broken.

## Use it

How to do things, in [using BudgetPilot](./using/README.md):

- [The dashboard](./using/dashboard.md): the first screen, and what each
  figure on it counts.
- [Find anything](./using/search.md): one search for the pages, the settings and
  your transactions.
- [Budgets](./using/budgets.md): a monthly limit per category, the three
  states a budget can be in, and carrying what you did not spend.
- [Reports](./using/reports.md): where the money went over a period, with
  charts and a projection over three months.
- [Importing a statement](./using/imports.md): CSV, Excel, OFX, QIF and
  CAMT.053 files, the import summary, the history, and how to undo a run.
- [Alerts](./using/alerts.md): what the bell counts and choosing what raises
  one.
- [Currencies and exchange rates](./using/currencies.md): your base currency,
  accounts in other currencies, and the rates behind every converted total.
- [Upcoming bills](./using/upcoming-bills.md): what is due, adding a
  recurring payment yourself, and correcting a flow the app got wrong.
- [Categories](./using/categories.md): the fourteen you start with, and
  what nature is for.
- [Categorization rules](./using/rules.md): the ones that ship, and writing
  your own.
- [Cash-flow forecast](./using/cash-flow-forecast.md): what feeds the
  projection, and what it means when it says nothing.
- [Savings goals](./using/savings-goals.md): the two tracking modes, and
  what a deadline adds.
- [Net worth](./using/net-worth.md): accounts and balances over time, and
  savings goals.
- [The transactions screen](./using/transactions.md): search, filters, editing
  a transaction, and what the CSV export contains.
- [Tags](./using/tags.md): labelling transactions across categories.
- [Receipts](./using/receipts.md): keeping a photo or a PDF with the
  transaction it belongs to.
- [Splitting a transaction](./using/split-transactions.md): one payment,
  several categories.
- [Two-factor authentication](./using/two-factor.md): turning it on, the
  recovery codes, and what happens if you lose access.
- [Exporting and restoring your data](./using/backup-restore.md): the two
  buttons in Settings, and why restoring replaces rather than merges.
- [Your account and settings](./using/account.md): language, base currency,
  light or dark theme, password, sessions, and deleting the account.
- [Use your account from a script](./using/api-access.md): an access token,
  with examples to fill a spreadsheet, add an expense or feed Home Assistant.
- [Ask a question about your accounts](./using/ask-the-assistant.md): the
  built-in assistant, what an answer holds, and turning it off.
- [Ask an AI assistant about your accounts](./using/ai-assistant.md): connecting
  Claude or another assistant, and what it sends to its provider.
- [The admin panel](./using/admin.md): managing accounts, and inviting
  someone to the instance.
- [What the security log records about you](./using/security-logging.md):
  what goes in, what never does, and how long it is kept.

**Bank sync is documented above in "Install it" rather than here, and that
is a decision rather than a gap.** [Bank sync](./bank-sync.md) is gated on
setup an operator does first: a provider account and its credentials. It
does not exist in the app until that is done. A how-to that began "first,
ask whoever runs the instance to enable this" would be the operator page
with an extra step in front of it, so it is documented once, where the work
starts.

## Look it up

Rules, limits and exact values, in [reference](./reference/README.md):

- [Dashboard](./reference/dashboard.md): every figure, the period choices,
  and the caps on each card.
- [Budgets](./reference/budgets.md): the 80% threshold, what the summary
  strip adds up, and the carry-over rules.
- [Reports](./reference/reports.md): the six figures, and the rule a
  recurring flow must meet to reach the projection.
- [Imports](./reference/imports.md): the accepted formats, the four counts,
  duplicate detection, and what deleting a run removes.
- [Currencies and exchange rates](./reference/currencies.md): which rate
  converts an amount, the notices under a total, and the limits.
- [Upcoming bills](./reference/upcoming-bills.md): the badges, the header
  total, the three windows, and declared recurring payments.
- [Categories](./reference/categories.md): naming rules, the eight
  natures, and what deleting one does.
- [Rules](./reference/rules.md): how matching works, and why a rule never
  overrides a category you set by hand.
- [Cash-flow forecast](./reference/cash-flow-forecast.md): the gates,
  the anchor and the three horizons.
- [Savings goals](./reference/savings-goals.md): tracking modes, fields
  and pace.
- [Net worth](./reference/net-worth.md): account types, and which of them
  the cash-flow forecast anchors on.
- [Split transactions](./reference/split-transactions.md): part counts,
  amount ceiling, rounding, CSV columns, refusal messages.
- [Two-factor authentication](./reference/two-factor.md): the code and
  recovery-code figures, rate limits, and how a locked-out account is
  recovered.
- [Backup and restore](./reference/backup-restore.md): what the file holds,
  what it leaves out, and what the validator checks.
- [Account settings](./reference/account.md): password rules, session
  lifetime, and where the language, currency and theme choices are stored.
- [API](./reference/api.md): the routes, their parameters and fields, the
  limits, and the rules of an access token.
- [The local model connection](./reference/ai-model.md): the
  assistant's connection to a model server, who decides what reaches it, what it asks of a
  model, and the pinned default.
- [AISVS map of the AI path](./reference/aisvs-map.md): every OWASP AISVS 1.0
  Level 1 and 2 requirement with its verdict, evidence and issue.
- [Testing guides beyond the security standards](./reference/testing-guides.md):
  for contributors, which guide answers which question when planning tests.

## Understand it

Why the app behaves as it does, in [explanation](./explanation/README.md):

- [Why a split row shows two amounts under a filter](./explanation/filtered-row-amounts.md).
- [What this does not do, and why](./explanation/what-this-does-not-do.md): the
  absences that are decisions rather than gaps.
- [Where this differs from other budgeting apps](./explanation/where-this-differs.md).
- [How the security claims were verified](./explanation/security-verification.md):
  what was tested, by whom, and what isn't covered.
- [How each release is tested](./explanation/release-testing.md): the checks on
  every change, the passes before a release, and the date of the last run.
- [Why the log looks like this](./explanation/logging-design.md): one JSON
  object per line, no addresses or messages, and what the hash chain proves.
- [Why the brand looks like this](./explanation/brand-identity.md): the folded
  ribbon, the lime accent, and what was rejected.

---

Contributing to the code instead? See
[CONTRIBUTING.md](../CONTRIBUTING.md) and [AGENTS.md](../AGENTS.md).
