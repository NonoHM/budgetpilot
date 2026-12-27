# What keeps private data out of what this repository publishes

This repository is public, and much of it is written with an AI coding
assistant that commits, opens pull requests and posts comments without a person
approving each action first. Everything it writes is published: files, commit
messages, pull request bodies, issues and comments. This page explains what
stops a secret or a piece of private data from reaching any of those, where each
check runs, and what no check catches.

The rule itself is in `AGENTS.md`, under « Never publish anything derived from a
real statement ». This page is the one place that says how the rule is enforced.
[How this project's security is verified, and by whom](./security-verification.md)
covers the security of the application; this page covers the repository around
it.

## Four classes of data, and who guards each

A guard is a check that refuses. A class with no guard names the issue that
tracks it.

| Class                              | What it is                                                                                                                                                  | Guards                                                                                                                                                                                       | Where they run                                                                                                                                                                                               | What none of them catches                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Secret                             | A credential, token or key                                                                                                                                  | `scripts/private-references-git.mjs`, `scripts/install-gitleaks.sh`, `.github/workflows/published-text-scan.yml`                                                                             | Git hooks and the pull request check (gitleaks); GitHub push protection, a repository setting, before a push is accepted; the daily scan (gitleaks over every ref, TruffleHog over issues and pull requests) | A secret in a format no scanner has a rule for                                   |
| Private reference                  | A claude.ai address, a path inside a home directory, a personal email address, an image from an outside host, a secret scanner's skip tag                   | `scripts/private-references.mjs`, `.claude/hooks/private-references.mjs`, `scripts/private-references-git.mjs`, `scripts/published-text-scan.mjs`, `src/lib/prose/privateReferences.spec.ts` | Agent hook, git hooks, pull request check, daily scan, and the unit suite over every tracked file                                                                                                            | Text typed by hand in the GitHub web UI, until the next daily scan               |
| Personal or statement-derived data | An IBAN, a French account number (RIB), a payment card number, a French phone number, a bank export or a PDF, and anything else taken from a real statement | `scripts/private-references.mjs`, `scripts/private-references-git.mjs`, `src/lib/prose/privateReferences.spec.ts`                                                                            | Everywhere the private-reference matcher runs; file names in the git hooks, the pull request check and the unit suite                                                                                        | A date, an amount, a name, a label or a row count with no pattern to match: #755 |
| Image metadata                     | Text inside an image or a PDF, such as the path it was saved from                                                                                           | `src/lib/prose/privateReferences.spec.ts` reads tracked binaries as bytes                                                                                                                    | The unit suite                                                                                                                                                                                               | Anything compressed or encoded inside the file: #755                             |

`privateReferencesClassification.spec.ts` reads this table: every path it names
must exist, and every row must name a guard or an issue.

### Where each guard runs

- **The agent hook**, `.claude/hooks/private-references.mjs`, runs before the
  assistant executes any command. It reads every command line, whatever the
  command, for every kind except home paths, which command lines name without
  publishing them. A command that could publish, because it names `git`, `gh`,
  `curl` or `wget` anywhere, is then checked against a closed list of accepted
  forms, and refused with the forms to use when any part of it matches none:
  - read-only and local `git` and `gh` commands, and `curl` or `wget` that send
    nothing;
  - `git commit`, `merge`, annotated `tag` and `push` with literal arguments,
    the message as `-m "<text>"`, `-F <path>`, or from a quoted heredoc;
  - `gh issue`, `gh pr` and `gh release` writes with literal flags, the body as
    `--body-file <path>` or from a quoted heredoc;
  - `gh api <path>` with literal fields, `-F body=@<path>` or `--input <path>`;
  - `gh project` reads, and `item-add` and `item-edit` on the public roadmap
    project only, with no flag that carries text;
  - beside those, only commands that cannot run what they are given, such as
    `grep`, `jq` or `head`, and `cd` to a literal directory.

  The body of an accepted form, file or heredoc, is then read with every kind.
  The hook fails closed: input it cannot parse, a file it cannot read, and a
  scan that does not finish in time are all refusals. It also refuses any
  abbreviation of `--no-verify`, a change to `core.hooksPath` or to git's
  `include` settings, and the `GIT_CONFIG_*` variables that could override
  them. A GitHub MCP tool's every string is read.

  The same hook also refuses privileged GitHub writes (#973): `gh pr merge` in
  every form, a review approval, `gh auth token`, a `git push` whose destination
  is `main`, a GraphQL mutation, and a `gh api` write to any path outside a
  closed list of issue, comment, label and milestone paths. A merge goes through
  the maintainer's merge script instead. The refusals hold when the command is
  fed to a shell through a heredoc or a here-string, which the hook reads as a
  command line of its own, and a shell that reads its program from a pipe is
  refused. The scan of published text covers the same paths.

  Its limit is that it reads command lines. A script the assistant writes, a
  program whose own argument runs what it reads, text produced only when the
  command runs (decoded, translated, built in another language), or a GitHub MCP
  tool can still call the API with the session's token. A push that takes its destination from
  git configuration does not name `main` on the command line, and a plain read
  of gh's configuration file prints the token (#983). What keeps the branch
  rules out of reach whatever the hook misses is the token itself, which has no
  Administration permission (#973).

- **The git hooks**, under `.githooks/`, read the staged lines and the commit
  message whoever typed them, and run gitleaks. `CONTRIBUTING.md` explains how
  to activate them.
- **GitHub push protection**, a repository setting enabled on 2026-09-27, runs on
  GitHub's side: it refuses a push, from the command line or the web interface,
  whose new commits carry a secret in a provider format it knows. It is the only
  guard nobody can skip from their own machine, and the only one that acts
  before anything is published. It reads secrets only, not private references.
- **The pull request check**, `.github/workflows/private-references-pr.yml`,
  reads the diff, every commit message, the title and the body, which is what a
  squash merge can copy onto `main`. It runs the base branch's copy of the
  scanner, so a pull request cannot weaken the check that judges it.
- **The daily scan**, `.github/workflows/published-text-scan.yml`, reads what
  is already published: every issue, pull request, comment, review, release and
  commit message, and the history of every branch and tag.
- **The unit suite** reads every tracked file on every run.

Every guard runs a planted positive through its own scanning path in the same
run, and refuses to report clean if the detector misses it. The matcher also
reads a decoded copy of each text, undoing backslash escapes (JSON and
CommonMark), `\u` escapes, percent-encoding, numeric and named entities, HTML
comments and UTF-16, repeated until nothing changes, so a reference hidden
behind any of them is found like a plain one.

### How a personal number is told from any other number

A guard that refuses ordinary numbers gets switched off, so each kind needs more
than its shape:

- **IBAN**: a known country, its length and the mod-97 check. In capitals or in
  small letters, with any separator a bank prints.
- **RIB**: 23 characters whose key is right.
- **Payment card**: a Visa, Mastercard or American Express prefix and a right
  Luhn digit.
- **French phone number**: no checksum exists, so only the common written forms
  count: `+33` or `0033`, a mobile number, or five pairs with the same
  separator, not part of a longer list of pairs. A landline written as ten digits in a row is not found.
- **Bank export or PDF**: the file extension. A CAMT statement is an XML file,
  as many harmless files are, so it is found by the IBAN it carries.

Published examples, test cards and placeholders such as `06 12 34 56 78` are
accepted, so a test or a page can use them. A file the repository needs, such as
a published standard, goes in `STATEMENT_FILES` with its reason.

### Checking a guard by hand in an assistant session

The agent hook reads every command line, so a command that spells a planted
address is refused before it runs, even one that only searches for it. Build
the address at run time instead, so the command line never contains it:

```bash
printf 'claude.a%s/x' i > planted.txt
```

The file then carries a claude.ai address for the guard under test to find,
while the command that wrote it carried none.

To search for the address, write the dot as a character class
(`grep 'claude[.]ai/'`). A backslash before the dot does not help: the matcher
undoes backslash escapes, so that search is refused like the address itself.

Push protection is a repository setting rather than a file, so no test reads
it. Its state is read from the repository settings:

```bash
gh api repos/NonoHM/budgetpilot --jq '.security_and_analysis.secret_scanning_push_protection.status'
```

It answers `enabled` while the guard is on.

## References

Each row is one claim this design relies on, with the identifier resolved in the
source's own text.

| Source                                                                                                                                                    | Identifier             | What it says                                                                                                                         | How it applies here                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| [OWASP ASVS 5.0.0](https://owasp.org/www-project-application-security-verification-standard/)                                                             | V13.3.1                | « Secrets must not be included in application source code or included in build artifacts. »                                          | The secret guards, over files and history                                   |
| [OWASP AISVS 1.0, Appendix C](https://raw.githubusercontent.com/OWASP/AISVS/main/1.0/en/0x92-Appendix-C_AI_for_Code_Generation.md)                        | AC.3.1                 | « The guidance is enforced in pre-commit hooks, IDE integrations, and CI. »                                                          | The rule is enforced by the git hooks, the agent hook and CI                |
| same                                                                                                                                                      | AC.3.2                 | « secret scanners with pre-prompt hooks all qualify »                                                                                | Hook output is redacted, because it reaches the model's context             |
| same                                                                                                                                                      | AC.4.2                 | « automated security testing runs on every pull request containing AI-generated code: [...] secret scanning »                        | The pull request check                                                      |
| [OWASP AISVS 1.0, C9](https://raw.githubusercontent.com/OWASP/AISVS/main/1.0/en/0x10-C09-Orchestration-and-Agentic-Action.md)                             | 9.2.1                  | « the agent runtime blocks execution of privileged, high-impact, or irreversible actions until explicit human approval is received » | Not adopted; see « Decisions and deviations »                               |
| [CWE](https://cwe.mitre.org/data/definitions/540.html)                                                                                                    | CWE-540                | « Inclusion of Sensitive Information in Source Code »                                                                                | The unit suite and the git hooks                                            |
| [CWE](https://cwe.mitre.org/data/definitions/615.html)                                                                                                    | CWE-615                | « Inclusion of Sensitive Information in Source Code Comments »                                                                       | Same guards; comments are not exempt                                        |
| [CWE](https://cwe.mitre.org/data/definitions/532.html)                                                                                                    | CWE-532                | « Insertion of Sensitive Information into Log File »                                                                                 | Every guard prints a redacted form; the workflow logs are public            |
| [CWE](https://cwe.mitre.org/data/definitions/200.html)                                                                                                    | CWE-200                | « Exposure of Sensitive Information to an Unauthorized Actor »                                                                       | The class every guard addresses                                             |
| [CWE](https://cwe.mitre.org/data/definitions/359.html)                                                                                                    | CWE-359                | « Exposure of Private Personal Information to an Unauthorized Actor »                                                                | Personal addresses, home paths and IBANs                                    |
| [CWE](https://cwe.mitre.org/data/definitions/212.html)                                                                                                    | CWE-212                | « Improper Removal of Sensitive Information Before Storage or Transfer »                                                             | The classification above                                                    |
| [MITRE ATLAS](https://raw.githubusercontent.com/mitre-atlas/atlas-data/main/dist/v6/ATLAS-2026.09.yaml)                                                   | AML.T0086              | « Exfiltration via AI Agent Tool Invocation »                                                                                        | The agent hook reads every write channel, not only `gh`                     |
| same                                                                                                                                                      | AML.T0057              | « LLM Data Leakage »                                                                                                                 | The threat the private-reference class describes                            |
| same                                                                                                                                                      | AML.M0033              | « Validation should be performed external to the AI agent. »                                                                         | The pull request check and the daily scan run outside the agent             |
| same                                                                                                                                                      | AML.M0029              | « Human In-the-Loop for AI Agent Actions »                                                                                           | Not adopted; see « Decisions and deviations »                               |
| [MITRE ATT&CK](https://attack.mitre.org/techniques/T1593/003/)                                                                                            | T1593.003, M1047       | « Ensure that any leaked credentials are removed from the commit history, not just the current latest version of the code. »         | The daily gitleaks run reads every ref, not only the tip of `main`          |
| [CIS Controls v8.1 guide](https://omnisoc.iu.edu/resources/crosswalks/cis_controls__v8.1_guide__2024_0801.pdf)                                            | 3.7                    | « Establish and Maintain a Data Classification Scheme »                                                                              | The table above                                                             |
| same                                                                                                                                                      | 3.13                   | « Deploy a Data Loss Prevention Solution »                                                                                           | The IBAN and personal-address kinds                                         |
| same                                                                                                                                                      | 16.12                  | « Implement Code-Level Security Checks »                                                                                             | The git hooks and the pull request check                                    |
| [SLSA v1.2, source track](https://raw.githubusercontent.com/slsa-framework/slsa/v1.2/docs/spec/v1.2/source-requirements.md)                               | Safe Expunging Process | « An organization MUST document the Safe Expunging Process and describe how requests and actions are tracked »                       | The decision record in `.private-references-baseline`                       |
| [OWASP Top 10 CI/CD](https://raw.githubusercontent.com/OWASP/www-project-top-10-ci-cd-security-risks/main/CICD-SEC-06-Insufficient-Credential-Hygiene.md) | CICD-SEC-6             | « automatic scanning upon each code push, and periodical scans on the repository and its past commits »                              | The pull request check and the daily scan                                   |
| [NIST SP 800-218](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-218.pdf)                                                              | PO.3.2                 | « Follow recommended security practices to deploy, operate, and maintain tools and toolchains. »                                     | Scanners pinned by version and checksum or digest, actions pinned by commit |

The following would apply, and are listed so the reader can see them. **ANSSI is
PROPOSED, not yet mapped** (`AGENTS.md`, « References »), so none of these is
claimed as satisfied. These positions are about how this repository is
developed; the product's AI path (no caller in 1.3, #1009) is read against PA-102 recommendation by
recommendation in the [AISVS map](../reference/aisvs-map.md), where R9, R27 and
R34 get their own verdicts.

| Source                                                                                                                                                      | Identifier | What it says                                                                                                                   | Position                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| [ANSSI PA-102](https://messervices.cyber.gouv.fr/documents-guides/Recommandations_de_s%C3%A9curit%C3%A9_pour_un_syst%C3%A8me_d_IA_g%C3%A9n%C3%A9rative.pdf) | R9         | « Proscrire l'usage automatisé de systèmes d'IA pour des actions critiques sur le SI »                                         | Deviated from; see below       |
| same                                                                                                                                                        | R25        | « Protéger le système d'IA en filtrant les entrées et les sorties des utilisateurs »                                           | The agent hook filters outputs |
| same                                                                                                                                                        | R27        | « Limiter les actions automatiques depuis un système d'IA traitant des entrées non-maîtrisées »                                | Not mapped                     |
| same                                                                                                                                                        | R30        | « Contrôler systématiquement le code source généré par IA »                                                                    | Deviated from; see below       |
| same                                                                                                                                                        | R34        | « Proscrire l'utilisation d'outils d'IA générative sur Internet pour un usage professionnel impliquant des données sensibles » | Not mapped                     |
| [ANSSI and BSI, AI Coding Assistants](https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/KI/ANSSI_BSI_AI_Coding_Assistants.pdf?__blob=publicationFile&v=7) | 3.4.2      | « Displaying Markdown images is also a common way to exfiltrate sensitive information »                                        | The external-image kind        |
| same                                                                                                                                                        | 4.1        | « how secrets (e.g., API keys) are currently managed and how they will be protected from leakage »                             | This page                      |

## Decisions and deviations

### No human approval before the assistant publishes or merges

Decided by the owner on 2026-09-26. The assistant commits, posts and merges
without a person approving each action, because an approval prompt on every
write would slow the work more than the owner accepts.

This deviates from AISVS 9.2.1, ATLAS AML.M0029, and ANSSI PA-102 R9 and R30,
all of which ask for a person before a high-impact or irreversible action, and
from AISVS AC.4.1 and AC.8.1, which ask for a human review and forbid an agent
merging what it generated. The compensating controls are the guards above: each
refuses rather than warns, each fails closed, and the pull request check and the
daily scan run outside the assistant. What stops a defective merge is a different
control: the branch rules on `main`, which require a pull request and the CI
checks and have no bypass. The decision is revisited if a leak gets past them.

The guards above cover what is published, not what enters the assistant's
context, so the [AISVS map](../reference/aisvs-map.md) records AC.3.1, AC.3.2 and
AC.4.2 as partly met, row by row, with the issue that closes each.

### Old session trailers are kept, not expunged

Before `attribution.sessionUrl` was set to `false` in `.claude/settings.json`,
Claude Code appended a session address to commit messages, and some of those are
on `main`. They are listed in `.private-references-baseline`, which the daily
scan reads, so it fails only on a finding that is not already there. The scan
fails as well on an entry that no longer matches anything, so the list cannot
outgrow what is actually there.

SLSA's source track allows expunging history « only [...] in order to meet legal
or privacy compliance requirements » and asks that the process be documented.
The documented outcome is not to rewrite: a rewrite does not remove the text from
forks, from pull request refs or from anywhere a commit id was already quoted,
branch protection forbids the force push it would need, and each address points
to a private session no public reader can open. The decision record, with its
date, is at the top of `.private-references-baseline`.

### The cloud session footer is accepted in what is posted on GitHub

Decided by the owner on 2026-12-27. A Claude Code cloud session adds a
« Generated by Claude Code » line to every pull request, issue and comment it
posts, and puts it back when the text is edited. The line is the same for
everyone and names no session or account, so refusing it blocked pull requests
and kept the daily scan red without protecting anything.

The pull request check passes over that exact line in the body, and the daily
scan passes over it in every text except a commit message. A longer address,
such as one that names a session, is still refused. gitleaks still reads the
rest of the pull request body.

### Four test values in the first commit are kept, as fingerprints only

gitleaks reports four findings in the history of every branch: throwaway keys in
the test environment file, a category rule field named `key`, and a test
password, all in the first commit and none a real credential. They are kept, for
the same reasons as the session trailers above.

They are listed in `.gitleaksignore`, the mechanism gitleaks documents, as one
fingerprint per finding (commit, file, rule and line) under a comment giving the
reason. The file holds nothing else: a full gitleaks report was committed here
first and replaced, because each entry also carried the author, the email, the
date and the commit message, which a list of reviewed findings does not need.

Every gitleaks call reads the file. The daily scan also checks it: without the
file, the findings in the history must be exactly the ones it lists, so a new
finding fails the scan and so does an entry that no longer matches anything.
gitleaks accepts a comment only as a whole line; a comment after a fingerprint
on the same line stops that fingerprint from matching.
