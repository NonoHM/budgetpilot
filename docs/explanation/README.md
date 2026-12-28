# Explanation

Why the app behaves the way it does, where the behaviour is deliberate and
surprising. Nothing here is needed to use BudgetPilot. It is here so that a
design decision is not mistaken for a defect and undone.

- **[Why a split row shows two amounts under a filter](./filtered-row-amounts.md)**:
  the same transaction displays a different amount depending on the URL, on
  purpose.
- **[Where BudgetPilot differs from comparable tools](./where-this-differs.md)**:
  three choices taken differently from the tools this one is compared against,
  and what each cost.
- **[How this project's security is verified, and by whom](./security-verification.md)**:
  what was tested, what is asserted on every run, what is not covered, and why
  none of it is an independent audit.
- **[How each release is tested](./release-testing.md)**: the checks on every
  change, the passes before a release, and the date of the last run.
- **[Why the log looks like this](./logging-design.md)**: one JSON object per line, no
  addresses or messages, and what the hash chain proves.
- **[What keeps private data out of what this repository publishes](./confidentiality-guards.md)**:
  which check owns each class of private data, where it runs, and what none
  of them catches.
- **[How BudgetPilot classifies the data it stores](./data-classification.md)**:
  five levels, what each may do in a log, an export, a prompt and after deletion, and
  the level of every stored column.
- **[What BudgetPilot deliberately does not do](./what-this-does-not-do.md)**:
  three capabilities other tools have that this one will not gain, and why.
- **[Why the brand looks like this](./brand-identity.md)**: the folded ribbon,
  the lime accent, the dark tile, and the candidates that were rejected.

If you want the steps, go to [using BudgetPilot](../using/README.md). If you
want the exact rules, go to [reference](../reference/README.md).
