# How each release is tested

Every change passes automated checks before it is merged. Before a release, a
code scan, a penetration test, a blind user test, an update test and an install test
look for what those checks cannot see.

No independent third party takes part in any of this. The maintainer runs it
all, and the scan, the penetration test and the blind testers are AI agents the
maintainer directs.

## Last run

For release 1.7.0. Dates are in UTC.

| Pass             | Date       | Code tested                                                                                                                                                                                                                                                                                                                     |
| ---------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code scan        | 2026-12-31 | What changed since 1.6.0: server, database and startup at [`611b3b4`](https://github.com/NonoHM/budgetpilot/commit/611b3b4a), pages, rules, exports and assistant at [`d299ffa`](https://github.com/NonoHM/budgetpilot/commit/d299ffa5). Then what [#1978](https://github.com/NonoHM/budgetpilot/pull/1978) added to the server |
| Penetration test | 2026-12-31 | `611b3b4`, then `d299ffa` for the prices of cryptocurrencies                                                                                                                                                                                                                                                                    |
| Blind user test  | 2026-12-31 | `611b3b4`, without 1.6.0 beside it                                                                                                                                                                                                                                                                                              |
| Update test      | 2026-12-31 | [`c85d3cd`](https://github.com/NonoHM/budgetpilot/commit/c85d3cd3), from 1.6.0 and back, with the Compose files of the release. An update cut halfway: `611b3b4` on PostgreSQL and MariaDB, `d299ffa` on SQLite                                                                                                                 |

Interface components, browser tests, documentation and dependencies were left out
of the scan.

A change merged after the commit in this table went through the automated checks
below, not through that pass.

## On every pull request

| Check         | What it proves                                                                                                        | Blocks the merge |
| ------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Code quality  | Lint, formatting and types are clean, and no page uses a browser feature that needs HTTPS without a fallback          | Yes              |
| Tests         | Unit and component tests pass, the app builds, and the main journeys work in Chromium                                 | Yes              |
| Databases     | Migrations apply to an empty SQLite, PostgreSQL 17 and MariaDB 11 database, and a shared suite passes on the last two | Yes              |
| Docker image  | The image builds, starts on each database, and runs without a shell or root rights                                    | Yes              |
| Known flaws   | The image holds no critical or high vulnerability that already has a fix (Trivy)                                      | Yes              |
| Compose files | Every documented combination is valid                                                                                 | Yes              |
| Setup guide   | The documented setup steps work from a clean copy                                                                     | No               |
| Code analysis | CodeQL looks for unsafe patterns in the code                                                                          | No               |
| Private data  | No known form of secret or private data in the change, its commits or its description                                 | No               |

« No » means that the check runs and reports, but GitHub does not refuse the
merge on its own. The checks are in
[`ci.yml`](../../.github/workflows/ci.yml), except CodeQL, which is a repository
setting, and private data, which has
[its own page](./confidentiality-guards.md).

A vulnerability can be accepted for at most 14 days, with a written reason, when
its fix cannot be installed yet. Every one is listed in
[`.trivy-waivers.yaml`](../../.trivy-waivers.yaml).

## Before a release

- **Code scan.** AI agents read what changed since the previous release and
  look for security flaws. Other agents then try to prove each finding wrong.
- **Penetration test.** Attacks on a running copy that holds made-up data, with
  and without reading the code. For the API, the list to cover is the
  [OWASP API Security Top 10 (2023)](https://owasp.org/API-Security/editions/2023/en/0x11-t10/),
  from « API1:2023 - Broken Object Level Authorization » to « API10:2023 -
  Unsafe Consumption of APIs ». The
  [retest policy](../../SECURITY.md#penetration-testing-and-retest-policy) says
  which changes need this test.
- **Blind user test.** Testers get goals, such as « keep the invoice of an
  expense », and no hint of where to click. They use a phone and a desktop
  screen size, and the previous release too when a comparison is needed. The
  database then shows whether each goal was really reached. The
  [protocol](../../.claude/skills/walk/references/blind-test.md) is public.
- **Update test.** A database of the previous release, filled with made-up data,
  is updated, compared row by row, then taken back by following
  [operations](../operations.md).

- **Install test.** The image about to be published is started the ways the
  guide describes, with the Compose files that ship. It runs by itself when a
  release is published, and an image that fails gets no version tag.
  [What it covers](#what-the-install-test-covers) is below.

Findings of the blind test become
[public issues](https://github.com/NonoHM/budgetpilot/issues). A security flaw
stays private until its fix is available, so this page gives the date of a pass
and not its result.

## What the install test covers

Each way to open the app is tried on each database, in each browser engine: 18
installs, each opened in 3 browsers.

| Way to open the app                             | Databases                   | Browser engines           |
| ----------------------------------------------- | --------------------------- | ------------------------- |
| `http://localhost`, with a port other than 3000 | SQLite, PostgreSQL, MariaDB | Chromium, Firefox, WebKit |
| Plain HTTP at the machine's network address     | Same                        | Same                      |
| Plain HTTP at the machine's name                | Same                        | Same                      |
| HTTPS with the Caddy overlay, by name           | Same                        | Same                      |
| HTTPS with the Caddy overlay, by address        | Same                        | Same                      |
| HTTPS with another proxy (nginx)                | Same                        | Same                      |

On each install, one browser creates the first account. Then every browser signs
in, opens every page that has no id in its address, adds a transaction, finds it
in the list and signs out. An error in the browser's console fails the test.

All the combinations run, and not only each pair of values. In one NASA system
that NIST quotes, one setting alone triggered 67% of the failures, and two
together 93%
([SP 800-142](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-142.pdf)).
The list of values matters most: a value nobody lists is never tried.
[Testing guides](../reference/testing-guides.md) says where to look for more values.

To run it on any image, on a machine with Docker and no BudgetPilot container:

```bash
INSTALL_IMAGE=ghcr.io/nonohm/budgetpilot:1.8.0 npm run test:installs
```

Add `-- --grep "LAN address"` for one way to open the app.

It doesn't cover:

- Safari on an iPhone or a Mac, Samsung Internet, or any phone. The WebKit
  engine is close to Safari, not the same.
- A certificate from Let's Encrypt, which needs a public domain. The test uses
  Caddy's own certificates.
- The AI overlay, the source build and the setup without Docker. The pull request
  checks cover their Compose files, the image build and the setup steps.
- arm64. The published arm64 image is only started, and asked for its sign-in
  page.

## When a bug reaches a release

The fix comes with two more things:

1. A test for every bug of the same kind, not only for the one that was reported.
2. A line in this table, which says why the checks let it through.

| Bug                                                                                                                              | Why no check saw it                                                                      | What looks for its kind now                                                          |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [#2014](https://github.com/NonoHM/budgetpilot/issues/2014): pages stopped over plain HTTP at a network address                   | Every test opened `localhost` or `127.0.0.1`, which browsers trust as if they were HTTPS | The install test, one browser test on every pull request, and the code quality check |
| [#2020](https://github.com/NonoHM/budgetpilot/issues/2020): Safari before version 27 didn't stay signed in on `http://localhost` | Every browser test ran in Chromium                                                       | The install test                                                                     |
| [#2019](https://github.com/NonoHM/budgetpilot/issues/2019): with the Caddy overlay, an address written as an IP never loaded     | The overlay was tried with a name                                                        | The install test                                                                     |

## When a release is published

The image is built for amd64 and arm64. It gets its version tag only if neither
one holds a critical or high vulnerability that already has a fix. The image and its
list of components (SBOM) are then signed, and the image signature is verified.
To verify it at home, follow [operations](../operations.md).

After that, the published image is scanned every day, because a flaw can become
known without any change to the code.

## What this does not prove

- A penetration test does not find everything. The OWASP testing guide says it
  « is generally inefficient at finding bugs and relies excessively on the skill
  of the tester »
  ([WSTG v4.2](https://github.com/OWASP/wstg/blob/v4.2/document/3-The_OWASP_Testing_Framework/0-The_Web_Security_Testing_Framework.md),
  read on 2026-12-28).
- An AI tester that succeeds proves little about a person. One that fails is the
  useful signal.
- For 1.7.0, the penetration test and the blind test ran on SQLite and a
  production build. The update test ran on SQLite, PostgreSQL and MariaDB, on
  amd64, in a Docker image built for the test, not the published one. No real
  bank, mail provider, phone or screen reader was part of any of them.
- The install test is new since 1.7.0: that release did not go through it.
- MySQL itself is not tested. MariaDB stands in for it.

The security controls, the self-assessment against OWASP ASVS and the known gaps
are in
[how this project's security is verified](./security-verification.md).
