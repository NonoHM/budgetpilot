# ASVS deltas since the last re-derivation

**This is not a current state, and it does not compose with the published figure.** It is a
dated list of movements to individual ASVS 5.0.0 Level 2 verdicts made since the assessment
[SECURITY.md](../../SECURITY.md) pins. Adding these entries to that figure is arithmetic on two
things that do not compose: the figure is a count over one commit, each entry below is a change
to one row on a later commit, and nothing here re-checks the rows an entry does not name. The
only way to get a current count is to re-derive the whole assessment, which is what the next
re-derivation is for.

**Why it exists.** The full self-assessment is not tracked in this repository, so a wave that
moves a verdict used to record the movement in a pull request body, which stops being consulted
the moment it merges. The published count then drifts with nothing watching. This file is the
durable half: the count stays point-in-time and honest about it, and the movements since are
readable by anyone who reads the claim.

**How it is written.** Append only. A new entry goes at the top with its date, the change that
caused it, and one line of why. An entry is fixed once its change is merged: if a later wave
moves the same row again, that is a new entry rather than an edit, because the point of the file
is the sequence. Every row is cited by its identifier and quoted from the standard rather than
recalled, per the same rule the assessment itself is held to.

**Verdict letters**, as the assessment uses them: `A` met and verified by attack, `C` met by
construction, `X` an argued exception, `N/A` not applicable with a stated reason.

---

## 2027-01-01, an administrator suspends a member or ends their sessions

Closes #2032 and #252. The letters are this change's own reading. `suspension.db-smoke.ts` covers each on
three engines.

| Row                  | Letter | Ground                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-7.4.2`       | `C`    | « Verify that the application terminates all active sessions when a user account is disabled or deleted (such as an employee leaving the company). » Suspending ends the sessions, the sign-ins at their code step and the access tokens in its own transaction. Every session is written by one function, which refuses a suspended account in the session's own transaction, so no way to sign in has to know about it. The readers of a session and of a token refuse one too. |
| `v5.0.0-7.4.5`       | `C`    | « Verify that application administrators are able to terminate active sessions for an individual user or for all users. » **Log out everywhere** does it for one member, after the administrator's own password and code.                                                                                                                                                                                                                                                         |
| `v5.0.0-15.4.2` (L3) | none   | Two administrators cannot suspend each other, or one suspend the other while leaving, into an instance with none: a suspended one no longer counts, under the lock #438 put there.                                                                                                                                                                                                                                                                                                |

Not covered: a request whose session was judged before the suspension finishes, and so do a bank sync
and an alert already being sent.

## 2027-01-01, a member changes their own email address

Refs #2030. The letters are this change's own reading. `emailChange.db-smoke.ts` covers them on three engines.

| Row                 | Letter | Ground                                                                                                                                                                                    |
| ------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-7.5.1`      | `C`    | The password, and the second factor when it is on, are asked for before the address can change. The code sent to the new address works only in that session.                              |
| `v5.0.0-6.3.7` (L3) | none   | The old address is told of the change, when a mail server is set and `BP_SECURITY_MAIL` is `on`, its default.                                                                             |
| `v5.0.0-6.3.8` (L3) | none   | With a mail server, an address another account uses gets the same answer as a free one. Without one the change cannot be made, and the refusal shows it: 5 tries in 15 minutes, 10 a day. |

## 2027-01-01, a deletion withdraws the bank consent

Closes #832. The letters do not move.

| Row             | Letter | Ground                                                                                                                                                                                                                                                                                         |
| --------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-14.2.4` | `C`    | The data classification said a deleted account's bank consent is revoked at the bank, and nothing did it. Forgetting a connection, deleting an account or a member, and a restore now ask the provider. `withdrawnConsent.db-smoke.ts` counts the requests on each of the four, three engines. |
| `v5.0.0-8.2.2`  | `C`    | The consents withdrawn are read by the member's own id, and the same suite leaves another member's connection alone.                                                                                                                                                                           |

## 2027-01-01, a change of access is told by email

Closes #2031. No letter moves: the first two rows are Level 3, above the level we are held to.
`securityNotice.db-smoke.ts` covers the first on three engines, from each screen that makes a change and what each server command calls.

| Row                 | Letter | Ground                                                                                                                                                                                            |
| ------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-6.3.7` (L3) | none   | A mail tells the account's address of a change or reset of the password, and of two-factor turned on, off or replaced, when a mail server is set. A change of address does not exist yet (#2030). |
| `v5.0.0-6.3.5` (L3) | none   | In part: a successful sign-in from a browser and system absent from the account's activity is told. A stranger with the same two is not told apart, and refused sign-ins wait for #930.           |
| `v5.0.0-2.4.1` (L2) | none   | At most 20 of these mails a day to one address for changes and 20 for sign-ins, so an account opened at a stranger's address cannot fill their mailbox.                                           |

## 2027-01-01, one table says who may do what

Refs #2010. Each page, form action and endpoint has a line in `src/lib/server/access/table.ts` with the
permissions it needs, and one check in the hook reads it first. A page refused to a member is
still loaded, so that its own refusal is drawn in the application: nothing of it is sent but a 403. The API keeps its own
contract. The letters do not move.

| Row             | Letter | Ground                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-8.1.1`  | `C`    | « Verify that authorization documentation defines rules for restricting function-level and data-specific access based on consumer permissions and resource attributes. » The function-level half is now the table itself, which the application obeys and `table.spec.ts` compares with the code.                                                                                                              |
| `v5.0.0-8.2.1`  | `A`    | « Verify that the application ensures that function-level access is restricted to consumers with explicit permissions. » What has no line is refused to everybody, an administrator too, so a forgotten route is closed and not open. `idor-two-account.spec.ts` plays every line of the instance as a member, one test per permission, and fails when one is missing from its list.                           |
| `v5.0.0-8.3.1`  | `A`    | « Verify that the application enforces authorization rules at a trusted service layer and doesn't rely on controls that an untrusted consumer could manipulate, such as client-side JavaScript. » The check runs in the server's hook, on the role read with the session of the request. Pages still refuse by themselves, and a change made by an administrator is still judged again in its own transaction. |
| `v5.0.0-16.3.2` | `A`    | « Verify that failed authorization attempts are logged. » A refusal by the check writes the same `authz_fail` line, `role_required`, as a refusal by a page.                                                                                                                                                                                                                                                   |

## 2027-01-01, a forgotten password is chosen again by email

Closes #2029. The letters are this change's own reading. The Level 3 rows are above the level we are held to,
and are named because the design follows them. `passwordReset.db-smoke.ts` covers each on three engines.

| Row                 | Letter | Ground                                                                                                                                                                                           |
| ------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `v5.0.0-6.4.3`      | `C`    | The link replaces the password and nothing else: the next sign-in asks for the second factor as before.                                                                                          |
| `v5.0.0-6.4.1`      | `C`    | The link works once, for one hour. It is signed over the password in force, so any change of password ends it, and a temporary password cannot be chosen again.                                  |
| `v5.0.0-7.4.3`      | `C`    | Every session, sign-in under way and access token ends in the transaction that changes the password.                                                                                             |
| `v5.0.0-14.2.1`     | `C`    | The token is after `#` in the address, which a browser never sends. It reaches the server in the body of a form.                                                                                 |
| `v5.0.0-2.4.1`      | `C`    | 5 requests in 15 minutes per visitor. An account receives 10 links a day from one visitor and 30 in all.                                                                                         |
| `v5.0.0-6.1.1`      | `C`    | No limit that one stranger fills keeps the owner from asking. What remains: several addresses together can use up the 30, and behind a proxy that hides visitors the limit is per address typed. |
| `v5.0.0-6.3.8` (L3) | none   | The answer is the same for an address with no account, and what differs happens a second after it.                                                                                               |
| `v5.0.0-6.3.7` (L3) | none   | A mail tells the account's address that the password changed. The other changes: #2031, below.                                                                                                   |

## 2027-01-01, the administrator role is given and taken back

Closes #438 and #1045. The letters do not move. Two rows are Level 3, above the level we are held to, and
are named because they say best what was wrong: the role was judged when a request's headers arrived, and
its body can follow minutes later.

| Row                  | Letter | Ground                                                                                                                                                                                                                                                                                |
| -------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-8.2.1`       | `A`    | `idor-two-account.spec.ts` plays every admin page and action as a member and as a visitor, and fails when a route that asks for an administrator is missing from its list. `privilege-escalation.spec.ts` tries other spellings of the address, other methods and headers.            |
| `v5.0.0-8.3.1`       | `A`    | A role sent with a sign-up or with a change to one's own account is not read. Nobody changes their own role.                                                                                                                                                                          |
| `v5.0.0-15.3.3`      | `A`    | The same role fields are added to every form the member's own battery sends, and the member is still refused the panel afterwards.                                                                                                                                                    |
| `v5.0.0-8.3.2` (L3)  | none   | A demotion counts from the next request. A request already under way has its role and its session judged again in the transaction that writes: inviting, creating or changing an account, a setting, lifting the AI halt. The instance's PDF style judges them just before its write. |
| `v5.0.0-15.4.2` (L3) | none   | The same transaction holds the administrator's row until it commits, so two administrators cannot demote or delete each other into an instance with none (`administrators.db-smoke.ts`, three engines).                                                                               |
| `v5.0.0-16.3.2`      | `A`    | The late refusal writes the same `authz_fail` line as the one on arrival.                                                                                                                                                                                                             |

## 2027-01-01, a renewed consent keeps the same accounts

Closes #1996. The letters do not move.

| Row            | Letter | Ground                                                                                                                                                                                                                                                                                                                 |
| -------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-8.2.2` | `C`    | A sync still reads only the accounts the connection's own session lists. It now skips an account the member left out of the consent and reads the others, and reads nothing when it cannot tell which account one is. `renewedConsent.db-smoke.ts` covers both, and a second member whose accounts carry the same ids. |

## 2027-01-01, a bank sync checks the consent

Closes #1438. The letters do not move.

| Row             | Letter | Ground                                                                                                                                                                                                                                 |
| --------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-8.2.2`  | `C`    | A sync asks the provider which accounts the connection's own session covers, and reads nothing when one of the connection's accounts is not among them. `consentedAccounts.db-smoke.ts` restores a backup that names another member's. |
| `v5.0.0-16.3.2` | `C`    | That refusal writes one `authz_fail` line, with `account` and never the identifier.                                                                                                                                                    |

## 2026-12-30, a receipt finds its transaction

Closes #1759. Transactions are proposed for a receipt that waits, and a linked one can be let go. The
letters do not move.

| Row             | Letter | Ground                                                                                                                                                                                                        |
| --------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-8.2.2`  | `C`    | Proposing resolves the receipt under the member's id and reads that member's transactions alone; letting go names the member, the receipt and the transaction. `receipts.db-smoke.ts` asks for another's.     |
| `v5.0.0-2.4.1`  | `C`    | Proposing has no limit of its own: it reads only the member's transactions, 10 on each side of the day at most. The dearest question, an amount found nowhere, takes 70 to 76 ms in SQLite over 100,000 rows. |
| `v5.0.0-14.2.1` | `C`    | The amount a member types to find a transaction is sent in the body of a POST that writes nothing, so that no address, history or proxy log keeps it.                                                         |

## 2026-12-30, receipts kept without a transaction

Refs #1759. A receipt can be stored before its transaction exists. The letters do not move.

| Row            | Letter | Ground                                                                                                                                                                                  |
| -------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-8.2.2` | `C`    | A receipt carries its member's id, and every lookup names it. Linking resolves the receipt and the transaction under that id; `receipts.db-smoke.ts` asks for another member's of each. |
| `v5.0.0-2.4.1` | `C`    | The same gate and quotas as a receipt sent to a transaction, and the ones that wait count in them.                                                                                      |

## 2026-12-29, two-factor that the instance can require

Closes #1740 and #155. The letters are this change's own reading, not a move from a recorded one.

### `v5.0.0-6.3.3`: `C` where the operator requires it, `X` at the default

> Verify that either a multi-factor authentication mechanism or a combination of single-factor
> authentication mechanisms, must be used in order to access the application.

With `BP_REQUIRE_TWO_FACTOR=everyone`, a member without two-factor reaches the page that sets it up
and nothing else, and their access tokens are refused. The default is `off`: an update must not lock
out a household that never asked for it, on an app often reached from the home network alone. The
setting is on the admin page and in [configuration](../configuration.md#require-two-factor-authentication).

### `v5.0.0-6.4.4`: `X`, an argued exception

> Verify that if a multi-factor authentication factor is lost, evidence of identity proofing is
> performed at the same level as during enrollment.

A member who lost the device and the recovery codes is let back in by a command on the server, not by
a page: an administrator's stolen session cannot use it. Whoever runs it knows the member, and the app
cannot check how. The page that gives the command
[asks for that check first](../troubleshooting.md#i-lost-my-two-factor-device). Until two-factor is
set up again, the password alone opens the account.

## 2026-12-28, exports counted per member

Refs #822, #1720. The CSV of the transactions and the backup each read a member's whole history.

| Row            | Letter | Ground                                                                                                                             |
| -------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-2.4.1` | `C`    | For exports: 30 in 15 minutes per member by default, 120 at most, one counter for every format and the backup, held under a burst. |

## 2026-12-27, receipts attached to transactions

Refs #1459. The app stores files a member uploads for the first time, so the rows about stored files
apply to a feature that did not exist when the assessment was made. The letters are this change's own
reading, not a move from a recorded one.

| Row            | Letter | Ground                                                                                                                                                           |
| -------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-5.1.1` | `C`    | Formats, sizes and what is done to a file are in [receipts](../using/receipts.md) and [configuration](../configuration.md#receipts).                             |
| `v5.0.0-5.2.1` | `C`    | 10 MB by default, 20 at most, read before the bytes are copied; no picture is decoded; at most 20,000 parts in one file, and a name read up to 1,000 characters. |
| `v5.0.0-2.4.1` | `C`    | For receipts: one file at a time per member, 20 waiting at most, and in 15 minutes twice what an account can hold.                                               |
| `v5.0.0-5.2.2` | `C`    | The type comes from the bytes, never from the name or the declared type, and the stored name takes the extension of that type.                                   |
| `v5.0.0-5.3.1` | `C`    | Outside the build's public folder, under a random name, reached only through a route that sends bytes.                                                           |
| `v5.0.0-5.3.2` | `C`    | The path is built from the member's id and a random id made by the server; the member's file name never reaches the disk.                                        |
| `v5.0.0-5.4.1` | `C`    | The name in `Content-Disposition` is the stored, cleaned one.                                                                                                    |
| `v5.0.0-5.4.2` | `C`    | RFC 6266: a plain ASCII form and an encoded one.                                                                                                                 |
| `v5.0.0-3.2.1` | `C`    | Attachment, `nosniff`, and a `sandbox` policy with `default-src 'none'`.                                                                                         |
| `v5.0.0-5.4.3` | `X`    | No antivirus: see below.                                                                                                                                         |

### `v5.0.0-5.4.3`: `X`, an argued exception

> Verify that files obtained from untrusted sources are scanned by antivirus scanners to prevent
> serving of known malicious content.

A scanner is a second service holding several hundred megabytes of signatures in memory, on installs
that are often one household on a small machine. What is served goes back to the member who sent it
and to no one else, as a download. The absence is written where the member and the operator read.

Two rows above the Level 2 target are met as well: `v5.0.0-5.2.4` (a quota of size and number per
member) and, for pictures only, `v5.0.0-14.2.8` (metadata removed; that of a PDF stays).
`v5.0.0-5.2.6` (a maximum in pixels) is not: the server decodes no picture, so an oversized one costs
only the browser of the member who sent it.

## 2026-12-29, receipts leaving with an export

Refs #1724. The receipts of the exported transactions can leave in one ZIP. The letters do not move.

| Row            | Letter | Ground                                                                                                                                                   |
| -------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v5.0.0-5.4.2` | `C`    | Names inside the ZIP are made from the day and the label: no path part, control character or name a system reserves, and no two alike.                   |
| `v5.0.0-8.2.2` | `C`    | The files are found through the member's own transactions, never from a receipt id in the request, and `receipts.db-smoke.ts` asks for another member's. |
| `v5.0.0-2.4.1` | `C`    | It counts as one export of the member's limit, takes 1 GB of receipts at most, and reads each file a block at a time.                                    |

One row above the Level 2 target is met as well: `v5.0.0-1.2.10`. No cell of the list of receipts
is a formula, and a label that starts like one gets a single quote.

## 2026-12-27, the rules for a new password

Closes #824, #511 and #244. One function, `auth/passwordPolicy.ts`, holds the rules for registration,
the forced change and Settings, and `passwordPolicy.spec.ts` counts every place under `src/` that hashes
a password, so a new one is seen.

### `v5.0.0-6.2.4`: `X` to `C`

> Verify that passwords submitted during account registration or password change are checked against
> an available set of, at least, the top 3000 passwords which match the application's password
> policy, e.g. minimum length.

About 31,000 entries of 12 characters or more ship with the app. Raising `BP_PASSWORD_MIN_LENGTH`
past 18 leaves fewer than 3000 that match: the sources hold no more at that length.

### `v5.0.0-6.2.8`: `X` to `C`

> Verify that the application verifies the user's password exactly as received from the user, without
> any modifications such as truncation or case transformation.

A new password over 72 bytes is refused, so bcrypt cuts none. One stored earlier with more than 72
bytes still signs in, and is still cut, until it is changed.

### `v5.0.0-6.2.9`: how it is read

> Verify that passwords of at least 64 characters are permitted.

Met for 64 characters of one byte each. 64 accented characters are 128 bytes and are refused.

### `v5.0.0-6.1.2` and `v5.0.0-6.2.11`: `X` to `C`

> Verify that a list of context-specific words is documented in order to prevent their use in
> passwords. The list could include permutations of organization names, product names, system
> identifiers, project codenames, department or role names, and similar.

> Verify that the documented list of context specific words is used to prevent easy to guess
> passwords being created.

The list is in [account settings](./account.md#password).

### `v5.0.0-6.4.1`: one gap closed

> Verify that system generated initial passwords or activation codes are securely randomly generated,
> follow the existing password policy, and expire after a short period of time or after they are
> initially used. These initial secrets must not be permitted to become the long term password.

The forced change accepted the temporary password itself as the new one. It is refused now. A
temporary password also ends by itself, whether an administrator or the
[command on the server](../troubleshooting.md#reset-it-on-the-server) made it: 24 hours after the reset
by default, and two minutes after its first sign-in.

### `v5.0.0-6.2.12`: `X` unchanged, progress recorded

> Verify that passwords submitted during account registration or password changes are checked against
> a set of breached passwords.

The bundled list comes from breaches and covers their most common entries only. A full comparison
needs an outside service or a very large file.

## 2026-12-27, no page kept by the browser

Refs #1191, #823. Measured in Chromium on a built server over HTTPS, back/forward cache on: before,
Back after a sign-out showed the member's transactions; after, it shows the sign-in page.

### `v5.0.0-14.3.2`: `X` an argued exception, to `A` met

> Verify that the application sets sufficient anti-caching HTTP response header fields (i.e.,
> Cache-Control: no-store) so that sensitive data is not cached in browsers.

The security-headers hook sends `Cache-Control: no-store` on every page, action answer and download,
and SvelteKit sends `private, no-store` on page data. Redirects and refusals answered before the hook
carry no member data. Fonts, scripts and icons stay cacheable for the same reason.

### `v5.0.0-14.3.1`: progress, still not met in full

> Verify that authenticated data is cleared from client storage, such as the browser DOM, after the
> client or session is terminated. The 'Clear-Site-Data' HTTP response header field may be able to
> help with this but the client-side should also be able to clear up if the server connection is not
> available when the session is terminated.

Signing out and deleting the account send `Clear-Site-Data: "cache", "storage"`. Left out on
purpose: `"cookies"`, which would clear every other service on the same registered domain. **Not
covered:** a browser with no connection at sign-out, another tab left open, a sign-in as someone else
over a live session, and a session that expires or is ended from another device (#952).

## 2026-12-27, access confirmed once to end sessions

Refs #1668. No letter moves; how one row is read does.

### `v5.0.0-7.5.2`: the proof can be up to 15 minutes old

> Verify that users are able to view and (having authenticated again with at least one factor)
> terminate any or all currently active sessions.

Ending sessions takes the password or the authenticator's code, and that proof holds on the same
session for `BP_ACCESS_CONFIRMATION_MINUTES` (15 by default, 1 to 120). The row sets no age for the
proof, so this is an argued reading. The window covers these two actions only, is never extended by
a use, and is closed by any other re-authenticated change. **Accepted:** while it is open, a copy of
that session's cookie can log the owner out everywhere; and a thief holding the cookie can guess
codes at five per five minutes, about 0.4 % a day, for the same gain. The rows under `v5.0.0-7.5.1`
keep asking for every factor, every time.

## 2026-10-28, secrets from files

Pull request #1111 (#826, #1099, decision record on #1099). **The letters below are quoted from
the local L2 assessment report (untracked, not in a clone, #601)**, which describes the assessment
of 2026-08-13 and not a current state. No row moves.

### `v5.0.0-13.3.1`: `X` unchanged, progress recorded

> Verify that a secrets management solution, such as a key vault, is used to securely create,
> store, control access to, and destroy backend secrets. These could include passwords, key
> material, integrations with databases and third-party systems, keys and seeds for time-based
> tokens, other internal secrets, and API keys. Secrets must not be included in application source
> code or included in build artifacts. For an L3 application, this must involve a hardware-backed
> solution such as an HSM.

The exception argued that a key vault is a dependency most single-household installs cannot run.
The app now reads `TOTP_ENCRYPTION_KEY`, `RATE_LIMIT_HASH_SECRET`, `BOOTSTRAP_TOKEN` and the
database password from a file named by `<NAME>_FILE`, which is what Docker and Compose `secrets:`,
Kubernetes secrets, systemd credentials and a vault agent writing a file deliver, so an operator who
runs such a solution can use it without the app calling a network service. The value is then absent
from the container's configuration (`docker inspect`, measured on the built image). It stays an
exception: the app neither creates nor destroys a secret, `npm run setup` still writes the plain
form into `.env`, and the bundled database overlays still take the plain password (#1109).

### `v5.0.0-13.3.2`: `C` unchanged, held by one more check

> Verify that access to secret assets adheres to the principle of least privilege.

With `BP_STRICT_SECRET_FILES=on`, every file a `<NAME>_FILE` names is judged by the same rules as
`.env` and the bank-signing key before it is read: owner, mode, every folder up to `/`, and no
symbolic link. The switch is off by default, as before, so the letter rests on the same ground it
did.

## 2026-10-09, a change to two-factor ends the other sessions

Branch `fix/949-sign-in-change-ends-other-sessions` (#949, ruled on the issue). **The letter below
is quoted from the local L2 assessment report (untracked, not in a clone, #601)**, which describes
the assessment of 2026-08-13 and not a current state. One row moves.

### `v5.0.0-7.4.3`: `C` to `A`

> Verify that the application gives the option to terminate all other active sessions after a
> successful change or removal of any authentication factor (including password change via reset
> or recovery and, if present, an MFA settings update).

The assessment's `C` rested on the password change, which revokes every other session in the
commit that writes it, and named the arguable part: « MFA settings updates (`confirmTotpSetup`,
`disableTotp`) do not revoke other sessions ». Both now do, in the commit that writes the factor
and replaces the acting session's token, by the owner's ruling that any change to how the account
signs in ends every other session. Turning two-factor off also ends sign-ins waiting at their code
step, and a password step that was comparing while two-factor was turned on or off is refused
rather than allowed to write a session proven under the old rule. Verified by attack on SQLite,
PostgreSQL and MariaDB: after each of the three changes, a session of the same account stops
resolving and one of another account does not (`auth/sessionRotation.db-smoke.ts`), and the two
interleavings are forced at the points where they land (`auth/pendingSignIn.db-smoke.ts`). The row
asks for the option; this goes further and does it without asking, as a password change already
did.

## 2026-10-07, the session inactivity timeout

Branch `feat/221-session-idle-timeout` (#221, ruled on #919). **Letters below are quoted from the
local L2 assessment report (untracked, not in a clone, #601)**, which describes the assessment of
2026-08-13 and not a current state. Two rows move.

### `v5.0.0-7.3.1`: `X` to `A`

> Verify that there is an inactivity timeout such that re-authentication is enforced according to
> risk analysis and documented security decisions.

The assessment's `X` was « There is no inactivity timeout ». A session now ends once it has gone
unused for `BP_SESSION_IDLE_TIMEOUT_HOURS` (default 168, accepted 1 to 720, ruled on #919), inside
its absolute lifetime (`SESSION_TTL_DAYS`, counted from sign-in with the value in force). The check is a `where` clause the database evaluates on every
request, the same one the token rotation of `v5.0.0-7.2.4` uses. Verified by attack: a session
aged one minute past the timeout stops resolving, having resolved one minute inside it, on SQLite,
PostgreSQL and MariaDB (`auth/sessionIdle.db-smoke.ts`); on the build, a browser whose session is
aged past the timeout is sent to sign in (`e2e/session-idle.spec.ts`). The rounding is stated: use
is recorded at most once per interval (an hour, or a twelfth of the timeout), so a session can end
up to one interval early, never late. The moment a session stops working is stored in `expiresAt`,
which 1.2.0 also reads, and only a use of a live session moves it later, so a raised timeout or a
rollback cannot revive an ended session; the property is asserted on all three engines, including
with no process running while the session goes idle.

### `v5.0.0-7.1.1`: `X` to `C`

> Verify that the user's session inactivity timeout and absolute maximum session lifetime are
> documented, are appropriate in combination with other controls, and that the documentation
> includes justification for any deviations from NIST SP 800-63B re-authentication requirements.

The assessment's `X` was « Neither figure is documented and the NIST justification clause is
untouched ». Both figures and their ranges are in
[Configuration](../configuration.md#passwords-and-sessions), and the deviation from NIST SP
800-63B-4's AAL2 figures for two-factor accounts is justified there as ruled on #919: no payment
initiation, re-authentication on each of the nine actions in `REAUTH_FACTORS`, a bounded lifetime,
and the inactivity timeout. Four other actions that change security state do not re-authenticate
yet (#880), and the page says so. An operator can apply the AAL2 figures with two settings, which
the same page names.

## 2026-10-06, a TOTP code is accepted once

Branch `fix/818-totp-single-use` (#818). **Letters below are quoted from the local L2 assessment
report (untracked, not in a clone, #601)**, which describes the assessment of 2026-08-13 and not a
current state. Both rows are corrections as well as movements: each letter was wrong on the commit
the assessment pinned, for the reason given under it.

### `v5.0.0-6.5.1`: `A` recorded, not met on that commit; `A` now

> Verify that lookup secrets, out-of-band authentication requests or codes, and time-based one-time
> passwords (TOTPs) are only successfully usable once.

The recorded evidence was « A TOTP code replayed within its window is refused ». The replay it
describes was on the same sign-in challenge, which is refused because the challenge is consumed,
not because the code is. Measured before this change against a real engine: one valid code was
accepted by two separate sign-in challenges, and by a sign-in followed by a re-authenticated action
(`disableTotp`), 2 times each, on SQLite, PostgreSQL and MariaDB. A code from outside the window was
accepted 0 times on both sides. The evidence was true and answered a narrower question than the
row asks.

Now every code is judged in one module, `src/lib/server/auth/totpAcceptance.ts`. Sign-in and
re-authentication go through `acceptTotpCode`, which records the time step of the code it accepts
on the user's row, in one conditional update that refuses any step at or below the last one, which
is what RFC 6238 section 5.2 asks: « The verifier MUST NOT accept the second attempt of the OTP
after the successful validation has been issued for the first OTP, which ensures one-time only use
of an OTP. » Enrolment judges its code without spending it, and writes its step in the same update
that stores the secret, so a refused enrolment spends nothing. Verified by attack in
`src/lib/server/auth/totpSingleUse.db-smoke.ts`, run by CI on PostgreSQL and MariaDB; on SQLite
locally for this change (#891): the same two figures are now 1, eight concurrent submissions of
one code are accepted once, an older code is refused after a newer one, the code that confirmed
enrolment cannot then sign in, and a refused enrolment leaves the owner's own enrolment accepted.

One case stays open by design: re-enrolling the SAME secret, through a hand-crafted request
since no screen offers it (every setup issues a fresh secret), moves the step back, so a code
spent before the disable can be accepted once more; it grants nothing, because posting the secret
means knowing it, and knowing it already mints every code.

Recovery codes were already single use, consumed by a conditional update on sign-in. Re-authentication
accepts one only to turn two-factor off, with the password, and spends it by the same update (#904,
#886); every other action refuses it.

### `v5.0.0-6.5.5`: `C` recorded; `X` now, argued

> Verify that out-of-band authentication requests, codes, or tokens, as well as time-based one-time
> passwords (TOTPs) have a defined lifetime. Out of band requests must have a maximum lifetime of 10
> minutes and for TOTP a maximum lifetime of 30 seconds.

The recorded evidence named « a bounded acceptance window » without its size. The window is one
step either side of the current one, so a code is accepted for up to 90 seconds from the start of
the step before its own. That is longer than the row's 30 seconds, so `C` did not hold, and the
position is now argued rather than claimed.

**The argument.** The step behind is RFC 6238 section 5.2's network-delay allowance: « We RECOMMEND
that at most one time step is allowed as the network delay. » The step ahead is the drift limit of
section 6, « a specific limit to the number of time steps a prover can be "out of synch" before
being rejected », which « can be set both forward and backward from the calculated time step on
receipt of the OTP value ». A phone a few seconds ahead of the server is the ordinary case on a
self-hosted instance with no time service of its own, and a window of 0 would refuse its codes for
part of every step. What the requirement protects against is a code that stays usable, and since
`6.5.1` above a code is accepted at most once whatever the window: the 90 seconds bound when a code
can be used, not how many times.

**What would close it:** a window of 0, refusing the drifting phone, or a measured drift per user
(section 6's resynchronisation), which nothing here does.

## 2026-10-05, session token rotation

Branch `fix/249-rotate-session-on-reauth` (#249, ruling R3 on #841). **Letters below are quoted
from the local L2 assessment report (untracked, not in a clone, #601)**, which describes the
assessment of 2026-08-13 and not a current state. One row moves.

### `v5.0.0-7.2.4`: `X` to `A`, with one argued remainder

> Verify that the application generates a new session token on user authentication, including
> re-authentication, and terminates the current session token.

The assessment's `X` named two gaps: no re-authentication minted a new token, and signing in over a
live session left the old token live. Both are closed. Every re-authenticated change in
`REAUTH_FACTORS`, and the forced password change, commits together with a new token for the session
that made it, and the token the request presented stops resolving; signing in revokes the session
the browser presented. Verified by attack: a copy of the cookie taken before the change answers 303
after it while the browser that made it stays signed in (`e2e/reauth-dialog.spec.ts`, run by CI on
the default SQLite engine), and `sessionRotation.db-smoke.ts` drives every key of the registry
through its route, run by CI on PostgreSQL and MariaDB and on SQLite for this change.

**The remainder, argued rather than closed:** a re-authentication whose action is then refused (a
session id that is not the caller's, a backup that does not parse) changes nothing, the token
included. The rotation is part of the change's commit so that a logout or a revocation landing
during the action's work is seen; rotating at the proof instead left that work as a window in which
a logout could not find the session. A refused action changes no privilege, which is the case the
requirement guards. A request carrying the replaced token is served as signed out without deleting
the cookie, so a concurrent tab cannot discard the new one. What stays, within the one round trip
between the commit and the browser storing the new cookie, and only for the owner racing
themselves in two tabs: a logout sent with the replaced token finds no session and ends nothing.
Closing it would need the previous token kept on the row.

## 2026-10-02, the data classification

Branch `docs/817-data-classification` (#817). **Letters below are quoted from
the local L2 assessment report (untracked, not in a clone, #601)**, which describes the assessment of 2026-08-13 and not a
current state. [Data classification](../explanation/data-classification.md) classifies all 253 stored
columns into five levels and states, per level, the requirements `14.1.2` lists. It is a document,
and **no row's letter moves**: all three rows below stay `X`, with progress recorded and what is
missing for each to move. An entry that reads as a movement where the letter has not moved is the
drift this file exists to prevent.

### `v5.0.0-14.1.1`: `X` unchanged, progress recorded

> Verify that all sensitive data created and processed by the application has been identified and
> classified into protection levels. This includes data that is only encoded and therefore easily
> decoded, such as Base64 strings or the plaintext payload inside a JWT. Protection levels need to
> take into account any data protection and privacy regulations and standards which the application
> is required to comply with.

Progress: every stored column, every field the prompt carries, every export field, the log sources
in `src/` and `boot.mjs`, and every outbound request is classified, and the regulation is named.
Missing for the row to move: the requirement names encoded data explicitly, and no search for
Base64 strings or token payloads beyond the Enable Banking JWT was made. Nothing fails when the
schema and the page disagree either (#852).

### `v5.0.0-14.1.2`: `X` unchanged, progress recorded

> Verify that all sensitive data protection levels have a documented set of protection requirements.
> This must include (but not be limited to) requirements related to general encryption, integrity
> verification, retention, how the data is to be logged, access controls around sensitive data in
> logs, database-level encryption, privacy and privacy-enhancing technologies to be used, and other
> confidentiality requirements.

Progress: a requirements table per level covers encryption, integrity, retention, logging, export,
the model, the bank API and deletion, and its gaps table names the issue for each requirement the
code does not meet. Missing for the row to move: the row names « access controls around sensitive
data in logs », and the page states no access requirement for the log. The stored event table that
would carry an application rule does not exist (#250, 1.4). Database-level encryption is recorded as
absent, and #850 files the missing operator-facing sentence.

### `v5.0.0-14.2.4`: `X` unchanged

> Verify that controls around sensitive data related to encryption, integrity verification,
> retention, how the data is to be logged, access controls around sensitive data in logs, privacy and
> privacy-enhancing technologies, are implemented as defined in the documentation for the specific
> data's protection level.

The assessment marked this `X` because `14.1.2` established there was no documentation to conform to.
A definition exists now, and the controls do not yet conform to it: see the gaps table. The `X`
stands, for a different reason.

## 2026-10-01, the error printer

Branch `fix/816-error-printer` (#816). **Letters below are quoted from
the local L2 assessment report (untracked, not in a clone, #601)**, which describes the assessment of 2026-08-13 and not a
current state. The 2026-09-26 entry below says `16.3.4` was met by the framework's default
`handleError`, which printed the whole error. That printer, and Node's own for an error that ends
the process, were the two places a database message reached the log. **No row's letter moves**: one
row's holder changes, and one row gains the two paths it had not reached.

### `v5.0.0-16.3.4`: `C` unchanged, now held by this code

> Verify that the application logs unexpected errors and security control failures such as
> backend TLS failures.

`hooks.server.ts` defines `handleError`, which logs every unexpected request error with its status,
method, path, an error id and the error's class and code, and returns the id to the 500 page. A
failing `init` or any unhandled rejection reaches `lastResortErrors.ts`, which logs the class and
code and exits 1, as Node's default did. The security control failures half of the row is not
touched here; it is #250's.

### `v5.0.0-16.2.5`: `A` unchanged, the two default printers closed

> Verify that when logging sensitive data, the application enforces logging based on the data's
> protection level. For example, it may not be allowed to log certain data, such as credentials or
> payment details. Other data, such as session tokens, may only be logged by being hashed or
> masked, either in full or partially.

Measured on the built server before the change, with a database error forced by a trigger that
quotes the refused row: a planted label reached the log on the boot path (SQLite and PostgreSQL)
and on the request path (PostgreSQL). Both printers now go through one rule, `loggableError` in
`server/errors.ts`: a class name and a short code, each checked against a pattern, and a message
only from an `OperatorFacingError`, the class for text the application wrote for whoever runs the
instance. `e2e/error-printer.spec.ts` asserts it on the built server.

### `v5.0.0-16.5.4`: Level 3, not claimed

> Verify that a "last resort" error handler is defined which will catch all unhandled exceptions.
> This is both to avoid losing error details that must go to log files and to ensure that an error
> does not take down the entire application process, leading to a loss of availability.

Outside the Level 2 target, and recorded so the new handler is not read as meeting it: it exits
the process, deliberately, because a boot that failed half way must not serve.

## 2026-10-01, the sign-in redirect

Branch `fix/redirect-target`, with a private security advisory. **Letters below are quoted from
the local L2 assessment report (untracked, not in a clone, #601)**, which describes the assessment of 2026-08-13 and not a
current state. After signing in, a visitor is sent to the target carried by the `redirectTo` query
parameter, and the check on that target let some values through to another host. The check now
accepts only an internal path, and `auth.ts` is the only production file that reads or writes the
parameter: no other `.ts` or `.svelte` file under `src/` names it, one comment quoting a measured
response excepted. **No row's letter moves**: one row gains a site the assessment never recorded,
and two rows change how they are held.

### `v5.0.0-3.7.2`: `X` unchanged, a second site found and closed

> Verify that the application will only automatically redirect the user to a different hostname or
> domain (which is not controlled by the application) where the destination appears on an
> allowlist.

The assessment's evidence names one site, the bank authorization redirect (#245), and argues the
exception there. **The sign-in redirect was a second site, unrecorded**, and on it the destination
was any host. It now redirects only to a path on the application's own origin, so it no longer
redirects off the domain at all. The `X` stands on #245 alone. `sign-in-exits.spec.ts` drives the
four sign-in exits with the bypass corpus, and `e2e/redirect-target.spec.ts` follows the redirect
in Chromium.

### `v5.0.0-1.2.2`: `X` unchanged, the exception now rests on one site

> Verify that when dynamically building URLs, untrusted data is encoded according to its context
> (e.g., URL encoding or base64url encoding for query or path parameters). Ensure that only safe URL
> protocols are permitted (e.g., disallow javascript: or data:).

The sign-in target refuses every value that carries a scheme, with or without slashes, since only a
path starting with a single slash is kept. The exception is now #245 alone.

### `v5.0.0-2.2.1`: `A` unchanged, evidence added

> Verify that input is validated to enforce business or functional expectations for that input.
> This should either use positive validation against an allow list of values, patterns, and ranges,
> or be based on comparing the input to an expected structure and logical limits according to
> predefined rules. For L1, this can focus on input which is used to make specific business or
> security decisions. For L2 and up, this should apply to all input.

The redirect target is validated positively: one leading slash, then visible ASCII only, with
backslashes, dot segments, encoded separators and a path that does not decode refused. The rule is `getSafeRedirect` in
`src/lib/server/auth.ts`. Its property test is judged by the WHATWG URL parser and by SvelteKit's
own `Redirect` constructor, neither of which the rule uses. It covers a target that would leave the
origin, collapse to an empty authority, fail to parse, fail as a header or fail to decode. The
refusals of targets that would stay on the origin (encoded separators, a space, DEL, a non-ASCII
character) are guarded by named test cases only.

---

## 2026-09-26, the write step owns its failures

Branch `fix/d3-write-failures` (#660, #662, #596, #595). **Letters below are quoted from
the local L2 assessment report (untracked, not in a clone, #601)**, which describes the assessment of 2026-08-13 and not a
current state. The import's write step (`createImportBatch`, then `persistImportedTransactions`)
used to let any failure reach SvelteKit's default handler as a bare 500 while rows it had already
written stayed in the ledger, with the batch's count at 0. It now resolves both references it is
handed with `userId` in the same where clause, counts what landed from the ledger, and returns a
failure the two import routes render as a sentence. **No row's letter moves**; one exception gains
a site, and three rows change how they are held.

### `v5.0.0-2.3.3`: `X` an argued exception, now at two sites

> Verify that transactions are being used at the business logic level such that either a
> business logic operation succeeds in its entirety or it is rolled back to the previous correct
> state.

**The second site is the import's row loop itself**, and it is recorded here rather than wrapped,
for the reason the 2026-08-17 entry gives for the first: the row writer catches a unique violation
and carries on, and on PostgreSQL a constraint violation aborts the enclosing transaction, so one
transaction around the loop would turn one duplicate row into a failed import. An import that fails
midway therefore leaves the rows written before the failure.

**What stands in for the rollback is disclosure and a repair.** The batch's `importedRows` is read
back from the ledger rather than accumulated, so the history names what landed; the failure leaves
the write step as a typed value carrying that count; and the screen says how many transactions were
saved and to delete the import from `/imports` before trying again. That delete is one transaction
and removes every row the import filed, which is the previous correct state the requirement asks
for, reached by the user rather than by the database. The argument is on
`persistImportedTransactions`'s docstring, and `writeStep.db-smoke.ts` performs the repair on three
engines.

### `v5.0.0-8.2.2`: `L1`, evidence added

> Verify that the application ensures that data-specific access is restricted to consumers with
> explicit permissions to specific data items to mitigate insecure direct object reference (IDOR)
> and broken object level authorization (BOLA).

The property was held by the write step's CALLERS, which resolve the account and the batch for the
session's user first (#596). It is now held by the write step too: `createImportBatch` and
`persistImportedTransactions` resolve `accountId` and `importBatchId` with `userId` in the same where
clause, before any row, and the batch must also be filed on the account being written to. Attacked
in `writeStep.db-smoke.ts` on SQLite, PostgreSQL and MariaDB, one clause per test: before the change
a foreign account received 2 rows, a foreign batch had 2 rows filed under it, and a foreign account
received a batch; after it, each is refused as not-found with 0 rows written.

### `v5.0.0-16.5.1` and `v5.0.0-16.5.3`: `A`, held by this code on the write path

> Verify that a generic message is returned to the consumer when an unexpected or
> security-sensitive error occurs, ensuring no exposure of sensitive internal system data such as
> stack traces, queries, secret keys, and tokens.

> Verify that the application fails gracefully and securely, including when an exception occurs,
> preventing fail-open conditions such as processing a transaction despite errors resulting from
> validation logic.

On the import write path the generic message was SvelteKit's default body. It is now a sentence
from the catalogue chosen by what the ledger holds, and the underlying error is never part of it:
`ImportWriteError` carries it as `cause` and its message names no value. Failing closed: the write
step's result has no success fields on its failure branch, so neither route can reach the summary
or the correction's delete after a failed write (`columns/page.server.spec.ts` asserts the delete
is not called).

### `v5.0.0-16.3.4` and `v5.0.0-16.2.5`: `C` and `A`, one path now logged by this code

> Verify that the application logs unexpected errors and security control failures such as
> backend TLS failures.

> Verify that when logging sensitive data, the application enforces logging based on the data's
> protection level. For example, it may not be allowed to log certain data, such as credentials or
> payment details. Other data, such as session tokens, may only be logged by being hashed or
> masked, either in full or partially.

`16.3.4` was met by the framework's default `handleError`, which printed the whole error. Catching
the write failure takes it off that path, so `writeImport.ts` logs one line itself: the stage, the
error names, a short code such as a SQLSTATE, and the count that landed. **Never the message**,
because a Prisma message can quote the arguments of the failed call, which here are a user's
transactions; `writeImport.spec.ts` asserts a label in the cause's message does not reach the log
while its code does.

### The chapters checked with nothing to add

V3 web frontend, V6 authentication, V7 session management and V11 cryptography were read against
this branch and none moves. A real archive that is not a workbook (#595) is now an `ImportFileError`
with its own sentence rather than a 500; that is `16.5.1` again on the parse side, and no new row.

## 2026-08-24, the write paths that name an account

**Verdict letters below are quoted from the local L2 assessment report (untracked, not in a clone, #601), which describes
commit `d9c116c` as assessed on 2026-08-13**, eleven days and roughly twenty commits before this
branch. That report's own opening says a refactor the next morning can move any verdict and nothing
in the file would notice, so these are letters AS OF THAT ASSESSMENT rather than a current state.
`v5.0.0-8.2.2` and `v5.0.0-2.2.1` are **L1** rows, not L2; `v5.0.0-15.3.3` is L2.

Branch `feat/statement-account`, second half. The account a statement belongs to became something a
user chooses, which added four write paths: creating an account from inside the import flow,
renaming one, archiving or reactivating one, and linking one to a net worth line. **THREE of the
four take an object reference from a browser.** The create path takes none, which is why it appears
under `15.3.3` below and not under `8.2.2`. **No row's letter moves.** Three rows gain evidence, one of them with a stated
limit that makes it weaker than the sentence the assessment published, and that is written down
here rather than left for a re-derivation to discover.

### `v5.0.0-8.2.2`: three new id-bearing actions, and where they are guarded

> Verify that the application ensures that data-specific access is restricted to consumers with
> explicit permissions to specific data items to mitigate insecure direct object reference (IDOR)
> and broken object level authorization (BOLA).

Each of the three resolves its reference with `userId` in the **same** where clause rather than as a
check afterwards, and answers not-found for a reference that does not resolve, whether it is missing
or somebody else's. All three write through an `updateMany` scoped by both columns and refuse on a
count of zero, so there is no window between reading a row and writing it.

**Asserted against a real engine, never only in a unit spec, and the reason is a measured green.**
A unit spec's fake decides what `findFirst` returns, so removing the ownership clause from the query
leaves it passing. That exact green happened earlier in this chantier, which is why the battery is
in `src/lib/server/accounts/manageStatementAccount.db-smoke.ts` and
`src/lib/server/import/resolveByChosenId.db-smoke.ts`. Break-checked by deleting the `userId` clause:
3 of 5 reddened on the resolution battery, and the two that stayed green are the calibration and a
case correctly indifferent to scoping, which a unit spec could not have told apart.

**STATED LIMIT, and it is a weakening of this row's published evidence rather than an addition to
it.** That evidence names `e2e/idor-two-account.spec.ts`, 23 id-bearing actions fired by a second
real account. These four are not among them. The property is asserted at the service layer against
a real database instead, which is a different and narrower thing: it proves the query is scoped, and
it does not prove the route reaches that query. Extending the two-account battery is the honest
follow-up and it is not in this change.

### `v5.0.0-15.3.3`: a one-field form is where nobody looks for mass assignment

> Verify that the application has countermeasures to protect against mass assignment attacks by
> limiting allowed fields per controller and action, e.g., it is not possible to insert or update a
> field value when it was not intended to be part of that action.

The rename form owns one field and the create sheet owns one field, which is exactly the shape that
gets waved through. `Account` carries five columns a request must not set: `source`, `discriminant`,
`netWorthAccountId`, `archivedAt` and `institution`. Each action reads its named fields out of
`FormData` and passes them to a service whose write is enumerated at the call, so a posted `source`
is inert because nothing reads it, not because a deny list refuses it.

**Positive rather than negative, deliberately.** A deny list has to be complete, and completeness is
a property nobody can check on the day a column is added. The rename service writes `name` and
`nameKey`; the archive service writes `archivedAt`; the link service writes `netWorthAccountId`.
Asserted rather than described: the tests post the forbidden fields and read the row back.

### `v5.0.0-2.2.1`: the net worth link validates positively against an allow list

> Verify that input is validated to enforce business or functional expectations for that input. This
> should either use positive validation against an allow list of values, patterns, and ranges, or be
> based on comparing the input to an expected structure and logical limits according to predefined
> rules. [...]

Truncated at the sentence that follows, which scopes the requirement by level and does not bear on
this change.

A net worth line has a type, and only some types are a thing a statement can be about. The link
calls `isLinkableNetWorthAccountType` rather than retyping its list, so the one definition of that
rule serves the savings goals that already used it and this. A house is not a cash line, and filing a
statement's transactions against one would put spending into an asset's balance.

A null clears the link and needs no lookup, because there is no reference to authorise.

### The chapters checked with nothing to add

Stated rather than left silent, because a change that adds four write paths and cites no row is
indistinguishable from one that did not look.

- **V6 authentication and V7 session management**: nothing here touches a credential or a session.
- **V11 cryptography**: no cipher was added, and the identifier fragment is stored as it is read.
- **V16 logging**: nothing on these paths logs. The refusal sentences carry an account NAME, which
  is the user's own word for their own account, and no fragment.
- **V14 data protection**: the fragment's classification is the 2026-08-22 entry above, unchanged.
  These paths read it and never widen where it goes.

`v5.0.0-3.7.2` and `v5.0.0-1.2.2` are the redirect rows a reader might expect from a form that
navigates on success. They do not apply: every one of these actions redirects to a path this
application owns, built from a constant rather than from input.

## 2026-08-22, the account identifier fragment and the backup

**Verdict letters below are quoted from the local L2 assessment report (untracked, not in a clone, #601), which describes
commit `d9c116c` as assessed on 2026-08-13**, nine days and roughly fifteen commits before this
branch. That report's own opening says a refactor the next morning can move any verdict and nothing
in the file would notice, so these are letters AS OF THAT ASSESSMENT rather than a current state.
Two rows the branch's design notes called L2 are in fact L1: `v5.0.0-14.2.1` and `v5.0.0-8.2.2`.

Branch `feat/statement-account`. Reading a statement now keeps at most four characters from the
end of the IBAN or account number it names (`Account.discriminant`), so a bucket can be shown as
`···4417` and recognised again from the same file shape (`ImportSourceSignature.discriminant`).
That is a new sensitive data class, and this entry is the backup half of it: the plaintext export
does not carry it. **No row's letter moves.** Two rows gain evidence toward a future re-derivation
and stay `X`, one is a constraint the change had to satisfy, and one is named only to refuse it.
Stated that way deliberately: a delta whose entries all read as movements inflates the published
figure by accumulation, which is the arithmetic this file's own header forbids.

### `v5.0.0-14.1.1`: a new data class, classified in the change that created it, row stays `X`

> Verify that all sensitive data created and processed by the application has been identified and
> classified into protection levels. This includes data that is only encoded and therefore easily
> decoded, such as Base64 strings or the plaintext payload inside a JWT. Protection levels need to
> take into account any data protection and privacy regulations and standards which the
> application is required to comply with.

**Why it moves rather than staying still.** The row is about the inventory, so a class that arrives
unclassified breaks it even though nothing about the old classes changed. Four characters are not a
payment instrument and are not an account number; among ONE HOLDER'S OWN accounts they are exactly
the attribute that tells two of them apart, which is the whole reason the app keeps them. The
protection level assigned is: at rest and on screen in the single form `···4417`, never in a log
line, a telemetry event, a crash breadcrumb or an error message, and never in an export. It is
written at the column (`prisma/schema.prisma`), at the export contract
(`src/lib/server/backup/schema.ts`) and on the user-facing page
(`docs/reference/backup-restore.md`), rather than in one place a reader has to already know about.

### `v5.0.0-14.2.4`: the control implemented at the export, and the row STAYS `X`

> Verify that controls around sensitive data related to encryption, integrity verification,
> retention, how the data is to be logged, access controls around sensitive data in logs, privacy
> and privacy-enhancing technologies, are implemented as defined in the documentation for the
> specific data's protection level.

**CORRECTED before merge: this row does not move, and the reason is two rows away.** The first
draft of this entry claimed `C`, met by construction. The assessment's own evidence for this row
refuses that: it is marked `X` because « the requirement asks whether controls are implemented AS
DEFINED IN the documentation for each protection level, and `v5.0.0-14.1.2` establishes there is no
such documentation. The controls exist; the specification they should conform to does not. » This
change writes a protection level for ONE class. It does not create the documented set of protection
requirements `14.1.2` asks for, so the precondition that makes this row unevaluable is untouched and
the row stays `X`. What follows is progress toward it, recorded as such, not a closure.

**The same correction applies to `14.1.1` above: it stays `X` too.** That row asks that ALL
sensitive data be identified and classified, and its recorded evidence is « No data classification
exists ». One class now does. That is one item, not an inventory, and an entry that reads as a
movement where the letter has not moved is the drift this file exists to prevent.

**The measurement that decided the design, made before the design.** There is no encryption of any
kind under `src/lib/server/backup/`: no cipher, no passphrase, no key derivation. The only
occurrences of the word are `credentialsEncrypted`, a column the export already refuses to carry.
So the export is plaintext JSON the user downloads and stores wherever they store files, and the
protection level above cannot be honoured by anything except not writing the value.

**What implements it.** `Account.discriminant` is absent from the export's account schema, and the
memory table is filtered at the QUERY (`where: { userId, discriminant: null }`) rather than mapped
afterwards, so a fragment is never read out of the database into this process at all. `.strict()`
on both objects makes it an interdict in both directions: no export writes one, and a hand-edited
file cannot smuggle one back in. Five break-checks, each reverted in a `finally`: adding
`discriminant: true` to the account select reddens 4 of the 5 new tests, dropping the query filter
reddens 3, and the calibration run before them is 0 failed / 5 passed.

**The compromise that was available and is refused in writing, at the code.** Exporting every
signature with its `discriminant` nulled out keeps the whole memory and none of the fragments, and
it is unsafe for a reason that lives two models away: two rows of one user that share a fingerprint
and differ only by fragment collapse onto one key, so a restore either violates
`@@unique([userId, fingerprint, discriminant])` mid-transaction, which on PostgreSQL takes the
whole restore with it, or lands two rows a later read cannot choose between and the memory then
answers with an arbitrary account. A wrong answer replayed for ever, manufactured by the backup.

### `v5.0.0-16.2.5`: a constraint the new refusal message had to satisfy

> Verify that when logging sensitive data, the application enforces logging based on the data's
> protection level. For example, it may not be allowed to log certain data, such as credentials or
> payment details. Other data, such as session tokens, may only be logged by being hashed or
> masked, either in full or partially.

Not a movement. The restore gained one refusal, for a memory naming an account the file does not
carry, and a refusal message is exactly the thing that travels: through a screenshot, a support
ticket and a clipboard. It names the first 12 characters of the header FINGERPRINT, which is a hash
of a bank's public column names and identifies a file shape rather than a person, the same handle
the duplicate-mapping refusal already uses. The payload carries no fragment for it to name, which
is the property above doing the work rather than a second rule.

### The chapters checked with nothing to add, and one row refused by name

Stated rather than left silent, because a change that touches an export and cites no row is
indistinguishable from one that did not look. V6 authentication, V7 session management, V8
authorization and V11 cryptography were read against this change: the export is still scoped by an
explicit `userId` on every query and the restore still writes only into the account performing it,
nothing here touches a session or a credential, and no cipher was added.

`v5.0.0-14.2.3` ("Verify that defined sensitive data is not sent to untrusted parties (e.g., user
trackers)...") is the row a reader might expect and it does NOT apply: a backup goes to the account
that asked for it, which is not a third party. Citing it would make this change look larger than it
is and devalue the citations that are real.

## 2026-08-22, version 3 of the deduplication key

Branch `feat/dedupe-key-v3`. The key that decides whether an imported transaction is one you
already have gains the account it lands on and the currency and exponent its amount is in, and
every field is now delimiter-encoded. Two rows move and one is a constraint restated.

### `v5.0.0-1.3.3`: `X` an argued exception at one site, to `C` met by construction

> Verify that data being passed to a potentially dangerous context is sanitized beforehand to
> enforce safety measures, such as only allowing characters which are safe for this context and
> trimming input which is too long.

**Why it moves, and the honest half is that the site was worse than the previous assessment
recorded.** The deduplication key is a delimited string whose structure decides identity, so a
field that can contain the delimiter can change the structure. The content branch was safe by an
argument: every field after the label was delimiter-free by its own grammar, so the boundaries were
recoverable from the right. That argument was nowhere in the tree, and the provider branch did not
satisfy it at all. `enablebanking:<providerAccountId>:<entryReference>` joined **two
provider-supplied values** with a colon both can contain, so `("a", "b:c")` and `("a:b", "c")`
produced one key. **Two real transactions then hold one identity and the second is dropped
silently**, which is the failure direction this repository has refused twice in writing.

Pre-existing rather than introduced: the v2 key had the same shape. Found by attacking the plan
rather than by anything failing.

**What closes it.** Every variable field is percent-encoded before it is joined, escape first, so
the map from fields to key is injective by construction rather than by an argument that has to be
re-derived each time a field is added. `import/dedupeKeyInjectivity.spec.ts` asserts it as a
property, calibrated against the pre-fix builder so a clean run means something: seed 20260822,
5 000 runs, the calibration finds `enablebanking:a:b:c` from `("a:b", "c")` against `("a", "b:c")`
and the current format finds nothing.

### `v5.0.0-2.2.1`: `C` met by construction, unchanged, at a site that did not meet it

> Verify that input is validated to enforce business or functional expectations for that input.
> This should either use positive validation against an allow list of values, patterns, and ranges,
> or be based on comparing the input to an expected structure and logical limits according to
> predefined rules.

**Not a movement, a repair.** The guard deciding whether a row can be keyed tested `type === null`.
`Transaction.type` is `string | null` in the database, so a null check reads as sufficient and is
not: an untyped caller reaches it with `undefined` and an older row can hold any string, and both
were interpolated straight into the key. A row with no direction produced a key reading
`...|undefined`, and every such row deduplicated against every other one. It is an allowlist of
`income | expense` now, and a row outside it is left unkeyed rather than wrongly matched. Caught by
a test, not by review.

### `v5.0.0-16.2.5`: a constraint the new boot pass had to satisfy

> Verify that when logging sensitive data, the application enforces logging based on the data's
> protection level. For example, it may not be allowed to log certain data, such as credentials or
> payment details.

A deduplication key contains the transaction's own label, which is a merchant name and therefore
personal financial data. The boot recompute reports progress per batch, because a boot that takes a
minute with no output is indistinguishable from a hung one and `docker compose up -d` gives an
operator no other window onto it. It reports counts only.

**The test asserting that could not fail when it was written**, and the correction is the entry: it
looked for `Docteur` in a message that would have carried the FOLDED `docteur fictif`, so appending
the whole key to the progress line gave 0 red across all sixteen tests. It folds both sides now and
also refuses anything containing the version marker, which is the general form rather than a list
of the strings one fixture happens to use.

### `v5.0.0-1.5.2`: two new sites, both met by construction

> Verify that deserialization of untrusted data enforces safe input handling, such as using an
> allowlist of object types or restricting client-defined object types, to prevent deserialization
> attacks.

The recompute reads the provider's entry reference out of `metadataJson`, which is a free-form
column a restore can fill from a file the user hands us, validated as a bounded string and never as
a shape. Both readers (`backup/import.ts` and `import/dedupeRecomputeBackfill.ts`) parse it inside a
`try`, refuse anything that is not a non-empty string, and fall back to the content branch. A throw
in the boot reader would take the instance down over a cell nothing else reads.

### The chapters checked with nothing to add

Stated rather than left silent, because a change that rewrites a stored identifier and cites no row
is indistinguishable from one that did not look. V3 web frontend, V4 API, V6 authentication, V7
session management, V8 authorization, V11 cryptography and V14 data protection were read against
this branch and none moves. Nothing here touches a session, a credential, a cipher or an
authorization decision; the recompute is scoped by `Account`, which belongs to one user, and every
entry point takes an explicit `userId` from `requireUser`.

And plainly: ASVS has nothing to say about whether a re-imported export creates a second copy of a
transaction. That is #464 and it is a correctness defect, not a security one. Dressing it in a row
would devalue every other citation in the assessment.

## 2026-08-17, the import correction that replaces the batch it corrects

Branch `feat/import-correction-replaces-batch`, at `a9f2a39` on that branch. A correction
launched from an existing import now deletes that import once the corrected rows are written,
which removes a state where an account held double its transactions. Two rows move.

### `v5.0.0-2.3.3`: `A` met, to `X` an argued exception at one site

> Verify that transactions are being used at the business logic level such that either a
> business logic operation succeeds in its entirety or it is rolled back to the previous correct
> state.

**Why it moves.** "Replace this import" is one business operation and it is not all-or-none. The
delete is a `prisma.$transaction`; the write that precedes it cannot be inside one at all, and
the reason is documented at `src/lib/server/import/persist.ts:288-295`: the row writer relies on
catching a unique violation and carrying on with the next row, and on PostgreSQL a constraint
violation aborts the enclosing transaction, so wrapping the import would turn one duplicate row
into a failed import. There is therefore no single transaction that can hold both halves, and a
crash between them leaves both imports present.

**The argument for the exception rather than an issue.** The ordering is the control, and it was
chosen for its failure mode: write, then delete. A crash between the two leaves the user with two
imports and a delete they can perform themselves, from a screen that now names each import by its
timestamp. The reverse ordering, delete then write, fails by destroying rows that the write might
then not produce, and that is unrepairable. So the operation is not atomic, and the non-atomic
state it can reach is the recoverable one by construction rather than by luck. The site is named
in the docstring on the replace block in `src/routes/import/columns/+page.server.ts`, together
with this argument, so the reason travels with the code rather than only here.

**What would close it.** Not a signature change: the constraint above says the write must stay
outside a transaction, so atomicity would have to come from somewhere else entirely, such as
writing into a staging batch and promoting it by an id swap. Not attempted in this wave.

### `v5.0.0-16.3.3`: exception enlarges

> Verify that the application logs the security events that are defined in the documentation and
> also logs attempts to bypass the security controls, such as input validation, business logic,
> and anti-automation.

**Why it enlarges.** The exception previously covered attempts to bypass a control: a rate
limiter tripping, an origin check refusing a POST, an input validation rejecting a row, all
silent. This wave adds a path on which an authorised, irreversible destruction of a user's own
data is equally silent. An import deleted by its owner, whether from the confirmation on
`/imports` or automatically as part of a correction, leaves no record that it existed, so an
operator answering "where did these transactions go" has nothing to read. That is a different
kind of gap from an unlogged bypass attempt and it is now inside the same exception.

Recorded on [#250](https://github.com/NonoHM/budgetpilot/issues/250), which covers the class.

### The chapters checked with nothing to add

Stated rather than left silent, because a wave that adds a delete path and cites no row is
indistinguishable from a wave that did not look. V1 encoding, V3 session management, V4 access
control, V6 authentication, V8 authorization and V11 cryptography were read against this wave's
changes and none of them moves: the delete is scoped by `userId` on a `findFirst` before it runs,
which is the control V4 already counts, and nothing here touches a session, a credential or a
cipher.

And plainly, because the temptation runs the other way: ASVS has nothing to say about the step
count of a repair, the tint of a confirmation dialog, or whether a destructive control arrives
pre-ticked. Dressing those in a row would devalue every other citation in the assessment.
