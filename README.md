<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="static/brand/logo-dark.svg">
    <img src="static/brand/logo-light.svg" alt="BudgetPilot" height="56">
  </picture>
</p>

<p align="center">
  Self-hosted personal budgeting. Your bank data never leaves your machine.
</p>

<p align="center">
  <a href="https://github.com/NonoHM/budgetpilot/actions/workflows/ci.yml"><img src="https://github.com/NonoHM/budgetpilot/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/NonoHM/budgetpilot/releases/latest"><img src="https://img.shields.io/github/v/release/NonoHM/budgetpilot?sort=semver" alt="Latest release"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-blue.svg" alt="License: Apache 2.0"></a>
  <a href="https://securityscorecards.dev/viewer/?uri=github.com/NonoHM/budgetpilot"><img src="https://api.securityscorecards.dev/projects/github.com/NonoHM/budgetpilot/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/14059"><img src="https://www.bestpractices.dev/projects/14059/badge" alt="OpenSSF Best Practices"></a>
</p>

![The BudgetPilot dashboard, filled with fake demo data](docs/screenshots/dashboard-desktop.png)

Think Monarch or YNAB, but on your own server. One Docker container, SQLite by default, French and English.

## Features

- **[Import](docs/using/imports.md)** CSV, Excel (XLSX), OFX/QFX, QIF or CAMT.053 statements, with duplicate detection. Some banks are recognised on their own; for any other, you map the columns once and the app remembers. Every open question (account, sign of amounts, date order) is one short step.
- **[Categories](docs/using/categories.md)** proposed from your own history, accepted one by one or all at once, with an exact undo.
- **[Rules](docs/using/rules.md)** (text or regex) that run on import and never override what you fixed by hand. A ready-made set ships with the app, and a correction you make can become a rule in one click.
- **[Several currencies](docs/using/currencies.md)**: accounts in their own currency, every total in yours, converted at each day's European Central Bank rate or one you type.
- **[Transfers](docs/using/transactions.md)** between your accounts, in one currency or two, proposed as pairs and kept out of income and expenses.
- **[Budgets](docs/using/budgets.md)** per category and month, filled from your history if you want, with optional carry-over and an alert that names the expenses behind it.
- **[Reports](docs/using/reports.md)**: income against expenses over 12 months, and a Sankey of where the money came from and went.
- **[Cash flow forecast](docs/using/cash-flow-forecast.md)** and **[upcoming bills](docs/using/upcoming-bills.md)**, from the recurring flows actually found in your history, plus any you add yourself. No machine learning, nothing sent anywhere.
- **[Net worth](docs/using/net-worth.md)** and **[savings goals](docs/using/savings-goals.md)** across all your accounts.
- **[Split transactions](docs/using/split-transactions.md)**, **[tags](docs/using/tags.md)** that cut across categories, and **[receipts](docs/using/receipts.md)** kept with the transaction they belong to.
- **[Statement check](docs/using/account.md#check-a-statement-against-your-transactions)**: compare an account with its bank statement and find the missing import or the duplicate.
- **[Alerts](docs/using/alerts.md)** in the app, as browser notifications, or through ntfy, Gotify or Apprise: low balance, budget nearly used up, large expense, weekly summary.
- **[Installable](docs/using/install-app.md)** on a phone or computer, with its own icon.
- **[API](docs/using/api-access.md)** with access tokens you limit and revoke, for a spreadsheet, Home Assistant or your own script.
- **[Light or dark theme](docs/using/account.md#change-how-the-app-looks)**, **[backup and restore](docs/using/backup-restore.md)** of all your data, **[two-factor sign-in](docs/using/two-factor.md)**, a [list of your sessions and recent sign-ins](docs/using/account.md#see-where-you-are-signed-in), and an **[admin panel](docs/using/admin.md)** for shared instances.
- **[Bank sync](docs/bank-sync.md)** (PSD2, via Enable Banking), optional and off by default.

## Quick start

You need Docker with the Compose plugin v2. No clone, no build, no Node.js.

```bash
mkdir budgetpilot && cd budgetpilot
curl -fO https://raw.githubusercontent.com/NonoHM/budgetpilot/main/docker-compose.prebuilt.yml
```

Create your `.env`. This block generates three secrets and pins the latest release. Paste it whole, once:

```bash
BUDGETPILOT_LOOKUP=$(curl -fsSL https://api.github.com/repos/NonoHM/budgetpilot/releases/latest \
  | grep -o '"tag_name": *"[^"]*"' | cut -d'"' -f4 | sed 's/.*v//')

if ! command -v openssl >/dev/null 2>&1; then
  echo "openssl is not installed, so no .env was written. Install it, then paste this block again." >&2
  false
elif [ -L .env ]; then
  echo ".env is a symbolic link, so nothing was written. Remove it or replace it with a regular file, then paste this block again." >&2
  false
elif [ -s .env ] && grep -q '^TOTP_ENCRYPTION_KEY=.' .env; then
  echo ".env already holds a TOTP_ENCRYPTION_KEY, so nothing was written: a new key would make every two-factor setup unreadable. To change version, see https://github.com/NonoHM/budgetpilot/blob/main/docs/operations.md#updating" >&2
  false
elif [ -s .env ]; then
  echo ".env already has content, so nothing was written. Move it aside first (mv .env .env.old), then paste this block again." >&2
  false
elif [ -z "$BUDGETPILOT_LOOKUP" ] && [ -z "${BUDGETPILOT_VERSION#v}" ]; then
  echo "Could not reach the Releases API, so no .env was written. Take the number from https://github.com/NonoHM/budgetpilot/releases/latest, run BUDGETPILOT_VERSION=x.y.z, then paste this block again." >&2
  false
else
  if [ -n "$BUDGETPILOT_LOOKUP" ]; then
    BUDGETPILOT_VERSION=$BUDGETPILOT_LOOKUP
  else
    BUDGETPILOT_VERSION=${BUDGETPILOT_VERSION#v}
    echo "Lookup failed, using $BUDGETPILOT_VERSION from your shell." >&2
  fi
  rm -f .env
  (umask 077 && cat > .env <<EOF
BOOTSTRAP_TOKEN=$(openssl rand -base64 32)
RATE_LIMIT_HASH_SECRET=$(openssl rand -hex 32)
TOTP_ENCRYPTION_KEY=$(openssl rand -hex 32)
BUDGETPILOT_VERSION=$BUDGETPILOT_VERSION
APP_PORT=3000
COMPOSE_PATH_SEPARATOR=:
EOF
  ) && { [ -e docker-compose.yml ] || echo 'COMPOSE_FILE=docker-compose.prebuilt.yml' >> .env; } \
    && echo "Wrote .env, pinned to BUDGETPILOT_VERSION=$BUDGETPILOT_VERSION."
fi
```

Then pull and start:

```bash
docker compose pull
docker compose up -d
```

Open **http://localhost:3000**. The sign-up form asks for the `BOOTSTRAP_TOKEN` from `.env` (`grep BOOTSTRAP_TOKEN .env`), and the first account becomes the admin.

Good to know:

- **Never paste the block again.** New secrets would lock out two-factor sign-in, so it refuses. To upgrade, change `BUDGETPILOT_VERSION` in `.env` and follow [updating](docs/operations.md#updating).
- **Port 3000 taken?** Change `APP_PORT` in `.env` and run `docker compose up -d` again.
- **Phone or another computer?** Set `ORIGIN` and `PUBLIC_INSTANCE=false` ([configuration](docs/configuration.md)). For a real domain with HTTPS, add the [Caddy overlay](docs/reverse-proxy.md).
- **Windows**: run the commands from Git Bash or WSL.

The [getting started guide](docs/getting-started.md) explains each line, and covers building from source or running without Docker.

## Known limitations

None of these costs you data:

- Reports compare part of this month against all of last month ([#435](https://github.com/NonoHM/budgetpilot/issues/435)).
- A balance saved in net worth cannot be listed or deleted. Saving the right one with the same date corrects it ([#436](https://github.com/NonoHM/budgetpilot/issues/436)).
- Rules cannot be reordered, and the oldest one that matches wins. The ready-made set ships switched on and is the oldest, so one of its rules can win over yours: **Preview** names the rule that applies
  ([#437](https://github.com/NonoHM/budgetpilot/issues/437)).
- The first account is the only admin, forever ([#438](https://github.com/NonoHM/budgetpilot/issues/438)). If its password is lost, no command resets it ([#1792](https://github.com/NonoHM/budgetpilot/issues/1792)).
- **Fill from history** can say "Average over 3 months" when it used one, and leaves out uncategorised spending without saying so ([#1787](https://github.com/NonoHM/budgetpilot/issues/1787)).
- Re-importing an export adds hand-entered transactions a second time ([#1183](https://github.com/NonoHM/budgetpilot/issues/1183)).
- Account email addresses must be plain ASCII ([configuration](docs/configuration.md#database)).
- Bank sync is demanding to set up. A wrong setting shows a short message at best, and nothing in the logs: follow [bank sync](docs/bank-sync.md) step by step.

## Documentation

| For             | Start here                                                                                                                                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Using the app   | [Using BudgetPilot](docs/using/README.md), [your account](docs/using/account.md)                                                                                                                                             |
| Installing      | [Getting started](docs/getting-started.md), [configuration](docs/configuration.md), [every setting](docs/configuration-reference.md)                                                                                         |
| Running it      | [Operations](docs/operations.md) (updates, backups), [reverse proxy](docs/reverse-proxy.md), [PostgreSQL or MySQL](docs/database-providers.md), [logs](docs/logging-tutorial.md), [troubleshooting](docs/troubleshooting.md) |
| Everything else | [Documentation index](docs/README.md)                                                                                                                                                                                        |

## Why this exists

My finances were a mess, and I wanted to test agentic AI coding on something real: an actual UI, actual users (well, me), and enough moving parts to show whether building with an AI assistant could produce something solid, not just a good demo.

I'm not a professional developer. I built this over several months with Claude, holding it to real standards anyway: security reviews, a real test suite, one consistent design system. Whether that worked is for you to judge by reading the code, not this README.

It isn't trying to replace Monarch or YNAB, and open source alternatives like Firefly III and Actual Budget are more mature. BudgetPilot is my take: local-first and private by default, shared in case it helps someone.

Import is where most of the remaining work is. OFX, QFX, QIF and CAMT.053 files are read directly, and Banque Populaire, Revolut and the app's own CSV are recognised automatically; any other bank works by mapping its columns. Contributions there are especially welcome.

## Tech stack

SvelteKit with Svelte 5, TypeScript, Node.js 26, Prisma (SQLite by default, PostgreSQL and MySQL/MariaDB optional), Tailwind CSS 4, Vitest, Playwright. Shipped as a signed, distroless Docker image with an SBOM.

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, tests and commit conventions. Using an AI coding assistant? Point it at [AGENTS.md](./AGENTS.md) first.

Release notes: [Releases](https://github.com/NonoHM/budgetpilot/releases) and [CHANGELOG.md](./CHANGELOG.md).

## Security

Report vulnerabilities privately, as described in [SECURITY.md](./SECURITY.md), never in a public issue. [How this project's security is verified](./docs/explanation/security-verification.md) says what has been checked, by whom, and what has not. No independent third party has audited it, and that page also explains [what the two OpenSSF badges do and don't measure](./docs/explanation/security-verification.md#the-two-badges-and-what-each-does-not-mean).

## License

[Apache License 2.0](./LICENSE), except [`docs/reference/standards/`](./docs/reference/standards/README.md), which holds third-party standards under their own licences: the OWASP ASVS, AISVS and LLM Top 10 texts under CC BY-SA 4.0, and ANSSI's generative AI guide under the Licence Ouverte 2.0, and the two fonts in [`src/lib/assets/fonts/`](./src/lib/assets/fonts/), under the SIL Open Font License 1.1 ([`static/fonts/`](./static/fonts/)). The [common password list](./src/lib/server/auth/commonPasswords.txt) is derived from [SecLists](https://github.com/danielmiessler/SecLists), MIT License, Copyright (c) 2018 Daniel Miessler.
