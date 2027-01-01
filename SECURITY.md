# Security Policy

BudgetPilot is a local-first personal finance app. It is designed so that,
by default, your financial data never leaves your machine: no bank cloud
sync, no scraping, no mandatory external calls. The optional PSD2 bank
connection via Enable Banking is opt-in and gated behind explicit
configuration and a host allowlist. The assistant, which reads a member's own
data to answer a question, is off until an operator connects it to a model
server (Ollama, or one that speaks the OpenAI-compatible protocol), behind the
same kind of allowlist. When that server is on another machine, each member
agrees before anything is sent to it, except for a host the operator declared as
local ([who decides](./docs/reference/ai-model.md#who-decides-what-reaches-the-model)).

## Supported versions

BudgetPilot released 1.0.0 on 2026-09-07 and continues on a rolling basis
(see [CHANGELOG.md](./CHANGELOG.md)). Only the latest published release is
supported with security fixes. There is no LTS branch, and no earlier minor
receives backported fixes.

## Reporting a vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

Report privately via
[GitHub Security Advisories](https://github.com/NonoHM/budgetpilot/security/advisories/new)
for this repository. Include:

- A description of the vulnerability and its impact.
- Steps to reproduce (a minimal repro is very helpful).
- The affected version/commit.

The maintainer, [@NonoHM](https://github.com/NonoHM), reads the reports and
answers within 14 days. Security reports come before any other work, but
there is no promised date for a fix: one person maintains this project.

## Security posture (high level)

- **Authentication**: opaque, hashed session tokens; bcrypt password hashing
  (cost 12 minimum); active login rate limiting (per email and per address,
  an IPv6 address counted by its /56, configurable; per email only for visitors
  whose [address doesn't reach the app](docs/reverse-proxy.md#visitors-who-share-one-address));
  TOTP/MFA with encrypted secrets and recovery codes, optional unless the
  instance requires it (`BP_REQUIRE_TWO_FACTOR`).
- **Data isolation**: every sensitive query is scoped to the authenticated
  user; the client never controls which user's data it can read or write.
- **API**: only with a personal access token its member created behind their
  password. It reads. Changing anything needs a permission off by default, and is
  limited per day. Tokens are stored as a hash, always expire, and end
  with a password or two-factor change. The session cookie opens nothing there.
  The MCP server that connects an AI assistant runs on the member's computer and
  goes through this API, with that token as its only right.
- **Registration**: closed (`admin_only`) by default, and self-registration
  must be explicitly opted into.
- **Cookies**: the session cookie is `Secure` unless the operator sets
  `PUBLIC_INSTANCE=false`, independent of `NODE_ENV`. One exception: an
  `ORIGIN` over http on `localhost`, `127.0.0.1` or `[::1]`, where the
  browser sends the cookie to its own machine only, and Safari before version 27
  refuses the flag.
- **Sensitive data at rest**: banking connection credentials and MFA secrets
  are encrypted (AES-256-GCM); raw metadata and banking payloads are never
  logged.
- **External calls are opt-in and allowlisted**: neither the AI
  (model server) integration nor the optional bank-sync (Enable Banking, PSD2)
  integration will contact any host that isn't on an explicit,
  configurable allowlist. Both are disabled by default. Alerts sent outside the
  app are off until a member turns them on, and go only to the servers the
  operator lists (`BP_ALERT_BROWSER_ORIGINS`, `BP_ALERT_PUSH_ORIGINS`). A
  notification of the browser is encrypted for that browser. Mail goes only to
  the server set in `.env`, over an encrypted connection whose certificate is
  checked; a clear one has to be asked for, and is refused with a password. A
  member's alerts go by mail only to an address whose code came back.
- **Backup/restore**: exports are scoped to the requesting user only; a
  restore is a full, transactional replacement, never a silent merge.

If you're evaluating BudgetPilot for a security-sensitive deployment, read
[`.env.example`](./.env.example): every security-relevant environment
variable is documented there with its safe default and the reasoning behind
it.

## Badges, and what they do and do not mean

Two badges are linked from the README. Neither is an audit, and they measure different
things.

**OpenSSF Scorecard** is automated. It scores repository and supply-chain process:
whether workflow tokens are scoped to the job, whether actions are pinned by commit
hash, whether a security policy exists, whether releases are signed. It does not read
this application's own code and it does not look for vulnerabilities in it. A high
Scorecard number says the repository is run a certain way. It says nothing about
whether the figures on your screen are right.

**The OpenSSF Best Practices Badge is self-certified.** The project answers a public
criteria list and nobody verifies the answers. Every answer and the justification
behind it are visible at
[the entry](https://www.bestpractices.dev/projects/14059), which is the only reason it
carries any weight: you can read what was claimed and check each claim against this
repository yourself.

Four criteria are answered **Unmet on purpose**, where a generous reading would have
passed:

- **`test_most`** (does the suite cover most branches, inputs and functionality): no
  coverage instrument is configured, so the claim would have nothing behind it. The
  suite is large, and large is not the same as covering.
- **`dynamic_analysis`**: no fuzzer and no web application scanner is run, and the
  alternative the criterion allows (an automated suite with at least 80% branch
  coverage) is unavailable for the same reason. A manual penetration test was run, and
  it is not the tool-driven input variation this criterion asks for.
- **`dynamic_analysis_enable_assertions`**: run-time invariants do exist and are
  enforced, but the criterion asks that they be checked during dynamic analysis, and no
  dynamic analysis is run for them to be checked during.
- **`warnings_strict`**: TypeScript runs with `strict` and `checkJs`, and unused
  variables are an error rather than a warning, but typescript-eslint sits at its
  `recommended` set rather than `strict`, so "maximally strict where practical" is
  arguable rather than true.

## Verifying what you run

From 0.11.1 onward, every published image is signed with cosign keyless through
Sigstore, and each release SBOM is signed separately. The verification command,
including the two flags without which the check proves nothing, is in
[`docs/operations.md`](./docs/operations.md) under "Checking the image is really ours".
0.11.0 is not signed: its signing run failed, and that is recorded in the same place.

## No independent audit has been performed

Stated plainly, because it is the question this file exists to answer: **no third party
has audited this project.** What exists is verification by the maintainer, documented so
that it can be checked rather than taken on trust:

- an owner-authorised penetration test of a local instance, with the retest rule below;
- a self-assessment against OWASP ASVS 5.0.0 Level 2, summarised in the next section;
- CodeQL static analysis on `main` and on pull requests from branches of this
  repository, those from a fork being read only once merged;
- Trivy against the built image on every pull request, and against the published image
  daily, with the publish gate refusing a release that carries a fixable critical or
  high finding.

That is a different and weaker thing than an external audit by people with no stake in
the result, and it should be weighed as such when deciding whether to trust this
project with financial data.

**[How this project's security is verified, and by whom](./docs/explanation/security-verification.md)**
gathers all of it in one place, including what is deliberately NOT covered and where this
project stands under the EU Cyber Resilience Act. How secrets and private data are kept out
of the repository's own commits, pull requests and issues is in
**[what keeps private data out of what this repository publishes](./docs/explanation/confidentiality-guards.md)**.

## Self-assessed against OWASP ASVS 5.0.0 Level 2

**Self-assessed against OWASP ASVS 5.0.0 Level 2. 122 of 253 in-scope requirements met
(33 verified by attack, 89 by construction), 80 not applicable with stated reasons, and
51 exceptions. Re-derived 2026-08-13 against commit
[`f85b37f`](https://github.com/NonoHM/budgetpilot/commit/f85b37f), by the maintainer,
unverified by any third party.**

Verdicts that have moved since that commit are listed, dated, in
[ASVS deltas](./docs/reference/asvs-deltas.md). **Those entries do not add up with the figure
above**: it is a count over one commit and they are changes to individual rows on later ones, so
the only way to a current count is the next full re-derivation. The list exists so that a
movement is readable by whoever reads the claim, rather than living in a pull request body that
stops being consulted once it merges.

**The figure above is wrong by two rows on its own commit.** `v5.0.0-6.5.1` (a TOTP code usable
once) was counted as met by attack, and a code was in fact accepted again on a second sign-in;
`v5.0.0-6.5.5` (a 30-second TOTP lifetime) was counted as met by construction, and the window
accepts a code for up to 90 seconds. Both are corrected, with the measurement, in the deltas entry
of 2026-10-06 ([#818](https://github.com/NonoHM/budgetpilot/issues/818)).

**This is not a claim of compliance, and no such claim exists to make.** OWASP certifies
nobody against ASVS and warns specifically against trust marks that assert compliance
with it. Anyone telling you a product is "ASVS certified" is describing something the
standard does not offer. What the standard does define is the shape of a verification
report: state the scope, summarise every requirement checked rather than only the
failures, name the exceptions, and say how they will be resolved. That is what this is.

Level 1 plus Level 2 is 253 of the standard's 345 requirements. Level 3 is deliberately
out of scope: it targets systems where a breach threatens life or critical
infrastructure, and claiming its scope in order to mark most of it not-applicable would
inflate the denominator without saying anything true.

### The limitation that governs this claim

**It is point-in-time.** ASVS asks whether a control held throughout, not whether it was
present on the afternoon of the assessment. Every verdict describes one commit on one
day. A refactor the next morning can move any of them and nothing here would notice.

Of the 122 met requirements, **104 could be asserted continuously by an automated check**
rather than by a person re-reading the code once a year.

**46 of the 253 in-scope requirements now are**, by tests that run on every push, at a
measured cost of 93 assertions for twelve seconds of CI. Five of the forty-five pin an
exception at its current wrong value, so the published claim is forced to move on the day
that gap is fixed. The rest of the number above remains a measurement with a date on it
rather than a property of the software. What is covered, and what it cost, is in
[how this project's security is verified](./docs/explanation/security-verification.md).

### The 51 exceptions

Published in full, at the level of individual requirements, because an exception list is
the useful half of an ASVS report and withholding it would leave you unable to check the
claim above. They are grouped below rather than tabulated, so that this section stays
true as issues close instead of freezing on the day it was written.

| Area                                      | Exceptions | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Security logging                          | 9          | [#250](https://github.com/NonoHM/budgetpilot/issues/250) covers the class. Authentication is logged (`v5.0.0-16.3.1`) and failed authorization attempts are logged, partly (`v5.0.0-16.3.2`): five paths that keep what resolves or narrow a list meet another account's id with no line, each reading under the caller's account only ([logging reference](./docs/logging.md), `authz_fail`). Attempts to bypass a control are logged, partly (`v5.0.0-16.3.3`): while security logging is on, every refusal by the rate limiter (sign-in, import, bank-connection start and alert test), every bank sync refused inside its six-hour interval and every refused outbound redirect writes a line; a cross-site form refusal cannot, because SvelteKit answers it before the application runs; a refused backup file writes `input_validation_fail`, while a refused form field does not yet ([#1081](https://github.com/NonoHM/budgetpilot/issues/1081)). Every deletion a member or an admin makes and every export write a record (`sensitive_delete`, `sensitive_read`), kept whatever the setting; an edit does not yet ([#1080](https://github.com/NonoHM/budgetpilot/issues/1080)). The count is the dated derivation's |
| Authentication and recovery               | 11         | New passwords are compared with the most common breached ones and with the words of the account's address, the app's name and the instance's host, not with a full breached list; no self-service password reset; and the rate limits are not fully documented ([#248](https://github.com/NonoHM/budgetpilot/issues/248))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Cryptography, transport and configuration | 12         | Includes database TLS ([#251](https://github.com/NonoHM/budgetpilot/issues/251)), HSTS max-age ([#247](https://github.com/NonoHM/budgetpilot/issues/247)), a redirect scheme allowlist ([#245](https://github.com/NonoHM/budgetpilot/issues/245)), cookie prefixes, and secrets held in environment variables rather than a vault                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Documentation of security decisions       | 10         | Data classification, cryptographic inventory, key-management policy, and the per-user data-access rule ([#246](https://github.com/NonoHM/budgetpilot/issues/246))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Session management                        | 6          | [Its own milestone](https://github.com/NonoHM/budgetpilot/milestone/7): idle timeout, re-authentication and session termination, grouped because they interlock                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Availability                              | 3          | `/reports` still has no rate limit, and nothing bounds concurrent imports ([#283](https://github.com/NonoHM/budgetpilot/issues/283)); the exports, the backup included, and the three import doors are rate limited. **Three** measured denial-of-service paths are closed, not two: the spreadsheet import bounds what a file expands to ([#254](https://github.com/NonoHM/budgetpilot/issues/254)), the backup restore bounds a payload's structure before parsing it ([#276](https://github.com/NonoHM/budgetpilot/issues/276)), and the CSV import now bounds the dimensions a parsed file may reach before any consumer reads it. The third was measured after this row first claimed two, and the row said two for as long as it was wrong. A visitor without a session can no longer send more than 16,384 bytes of body to any page ([#1434](https://github.com/NonoHM/budgetpilot/issues/1434)); a signed-in body is held to the largest backup or receipt the instance accepts ([#1738](https://github.com/NonoHM/budgetpilot/issues/1738))                                                                                                                                                                          |

Every exception either has an issue above or is a documentation or hardening gap with no
reachable path to it. **None of the 51 is a known-exploitable defect**: an exception means
a control the standard asks for is absent or unverified, not that an attack against it
has been demonstrated.

Two entries were recorded as contradictions to re-argue rather than defects to fix. One
was re-argued and reversed: ASVS asks for session-token rotation on re-authentication,
which this project first declined and now does, with every re-authenticated change,
every password change and every sign-in
([#249](https://github.com/NonoHM/budgetpilot/issues/249)). The other stands: ASVS asks
for configurable cryptography, which this project refuses because a configurable
algorithm is a downgrade surface.

### What this does not tell you

The same warning as the two badges above, and it is the one that matters most here.
**ASVS is a floor, not a ceiling.** The worst defect this project has had was a backup
payload that could write a split transaction whose parts did not sum to the parent,
inventing money in every total the app displayed, permanently and undetectably. It maps
to almost no ASVS requirement: the closest one is answered "met" here, on the strength of
the very invariant that had the hole. A high score on this standard is not a statement
that the figures on your screen are right.

## Self-assessed against OWASP AISVS 1.0, for the AI path

Since #1995 a route answers a member's question with a model, and no screen offers it yet. The map's
rows still describe 1.3, which made no call to a model (#1009), where most requirements
have nothing to attach to and the rest bear on the connection and the Compose overlay that still
ship. The verdicts the removed advice earned are in the page's history. Its counts fell because
the scope fell: no gap was closed by removing the feature, and the page says so beside them. The AI path is mapped separately, against every Level 1 and Level 2 requirement of
the OWASP AI Security Verification Standard 1.0, in the
[AISVS map](./docs/reference/aisvs-map.md): one verdict per requirement, the evidence, and the
issue that closes each gap. Its counts are on that page and nowhere else, because a test
recomputes them from its rows. The same page maps how this repository is developed with an AI
assistant (Appendix C), counted separately, and the three references that bind the AI path
beside it: the OWASP Top 10 for LLM Applications, ANSSI-PA-102 and the scope of the EU AI Act.

Self-assessed by the maintainer and unverified by any third party, like the ASVS figure above.

## Penetration testing and retest policy

A full application penetration test is the annual-equivalent baseline. It
attacks the running instance (access control both axes, injection, XSS, CSRF,
authentication and session, file upload, backup-restore integrity, SSRF, and
the money invariants) with reproducible evidence. It is the adversary-emulation
layer, and it does not overlap with the automated scanning below.

After a baseline pass, a **new pass is run only when a change touches one of
these surfaces**:

- authentication or session handling;
- a write path, or a new one;
- a new user-supplied input that reaches storage or rendering;
- access control, horizontal or vertical.

A change that touches none of these does not need a pass. By that rule:

- **Needs a full pass**: account reconciliation, and any OIDC or passkey work.
- **Needs a short pass** (it touches a money read): the computed-balance work.
- **Does not need a pass**: the Sankey view, loan-amortisation display, and
  pure rendering changes.

Releases follow the process in [`CONTRIBUTING.md`](./CONTRIBUTING.md); this
policy decides whether a release's changes require a security pass before it
ships, so it is not re-argued each time.

**Automated scanning is not a substitute.** The daily image scan, the publish
gate, per-PR Trivy, and CodeQL cover known-CVE exposure and configuration
drift. They are not adversary emulation and do not replace the pass above.
