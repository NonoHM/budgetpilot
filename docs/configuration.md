# Configuration

For operators. Everything can be configured in `.env`, sitting next to your
compose file, and an administrator can change the everyday settings
[on the admin page](#settings-on-the-admin-page) instead. [Configuration reference](configuration-reference.md) lists every
variable with its default and the values it accepts; it is generated from the
code, so it cannot fall out of date. This page is the prose version: what you'd
actually want to change, and why.

After editing `.env`, restart the app for it to take effect:

```bash
docker compose up -d
```

## The three secrets

Required. The app refuses to start without `RATE_LIMIT_HASH_SECRET` or
`TOTP_ENCRYPTION_KEY`, and without `BOOTSTRAP_TOKEN` until you've created
your first account.

| Variable                 | What it does                                                                                                                                                                  | If it's missing                                                                                                                                                                                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BOOTSTRAP_TOKEN`        | Gates account creation while registration is closed                                                                                                                           | Crash at startup with `BOOTSTRAP_TOKEN is required to create the first account`, but only while the instance still has no admin account. Once you have one, a blank value is a warning: registration then only works through an invitation link. Not used at all in `open` mode |
| `RATE_LIMIT_HASH_SECRET` | HMAC key for the emails and IPs stored by login rate limiting, so they're never in clear text. A second key derived from it hashes the account numbers of remembered accounts | Crash at startup with `RATE_LIMIT_HASH_SECRET is required`                                                                                                                                                                                                                      |
| `TOTP_ENCRYPTION_KEY`    | AES-256-GCM key encrypting two-factor secrets at rest                                                                                                                         | Crash at startup with `TOTP_ENCRYPTION_KEY is required`                                                                                                                                                                                                                         |

`TOTP_ENCRYPTION_KEY` is the one to never lose or rotate casually: change it
and every account with two-factor enabled is locked out of its second
factor. Rotating `RATE_LIMIT_HASH_SECRET` resets rate-limit counters and
makes every remembered account stop matching: nothing is lost or misfiled,
the next statement of each account asks again which account it goes to,
and the answer is remembered anew. The old entries stay listed under
**Settings** > **Data** > **Remembered accounts** until you forget them. It also changes the
keys that hash client addresses and accounts in the log, so a line written
before the rotation matches only under the old secret
([logs](./logging-howto.md#read-lines-written-under-a-previous-secret)).

`npm run setup` regenerates all three, so don't rerun it on an instance you
already use. Edit `.env` directly to flip a single setting.

Keep `.env` readable by your account only: `chmod 600 .env`. `npm run setup`
and the `.env` block in the README already do. When the `.env` in the directory the app starts from can be read
or written by other accounts on the machine, the app logs a
`budgetpilot.config.env_file_exposed` warning at startup with the mode it
found ([logs](./logging.md#what-to-do)). It reads that one file only, not
`.env.local` or a file passed with `--env-file`. Under Docker it cannot check:
Compose reads `.env` on the host and the container never sees the file. Under
WSL on `/mnt/c` (drvfs mounted without the `metadata` option), `chmod` has no
effect and the warning keeps the mode it found, so keep the install in the Linux
filesystem. Under Git Bash, Node runs as a Windows program and the check is
skipped.

## Secrets in files

To keep a secret out of `.env` and out of `docker inspect`, put it in a file
and give the app the file's path in a variable named after the secret with
`_FILE` added:

| Variable                      | Holds the path of a file containing                                   |
| ----------------------------- | --------------------------------------------------------------------- |
| `TOTP_ENCRYPTION_KEY_FILE`    | `TOTP_ENCRYPTION_KEY`                                                 |
| `RATE_LIMIT_HASH_SECRET_FILE` | `RATE_LIMIT_HASH_SECRET`                                              |
| `BOOTSTRAP_TOKEN_FILE`        | `BOOTSTRAP_TOKEN`                                                     |
| `DATABASE_PASSWORD_FILE`      | the database password, which the app puts into `DATABASE_URL` for you |
| `BP_SMTP_PASSWORD_FILE`       | `BP_SMTP_PASSWORD`                                                    |
| `BP_EODHD_API_KEY_FILE`       | `BP_EODHD_API_KEY`                                                    |
| `BP_COINGECKO_API_KEY_FILE`   | `BP_COINGECKO_API_KEY`                                                |
| `BP_LLM_API_KEY_FILE`         | `BP_LLM_API_KEY`                                                      |

This is the convention of the official Docker database images, so a Docker
Compose `secrets:` entry, a Kubernetes secret, a systemd credential or a vault
agent that writes a file all work. For example, with Compose:

```yaml
services:
  budgetpilot:
    environment:
      TOTP_ENCRYPTION_KEY_FILE: /run/secrets/totp_key
    secrets:
      - totp_key
secrets:
  totp_key:
    file: ./secrets/totp_key
```

Compose mounts such a file with the owner and mode it has on the host, and the
app runs as user 65532, so give the file to that user:

```bash
sudo chown 65532 secrets/totp_key && sudo chmod 600 secrets/totp_key
```

The app reads each file once when the container starts, before anything else,
and removes line breaks at the end of it. A file that is empty after that
counts as not set, like an empty variable. After you change a secret file,
restart the app: the commands in `scripts/` read the file when you run them,
while the running server keeps the value it read at its start.

The app refuses to start, and says why, when:

- you set both forms of one secret, such as `TOTP_ENCRYPTION_KEY` and
  `TOTP_ENCRYPTION_KEY_FILE`: set one, so the value the app runs with is the
  one you edit. An empty variable, as `.env.example` ships them, counts as not
  set;
- the file cannot be found or read. The message names the variable and the
  error code, and not what the variable holds, in case the secret itself was
  written where the path belongs. With `BP_STRICT_SECRET_FILES=on`, a file that
  exists but fails a check is named by its path, as described below;
- `DATABASE_PASSWORD_FILE` is set and `DATABASE_URL` does not name a PostgreSQL
  or MySQL server with a user, or already holds a password, inside the address
  or as `?password=`. Write the URL with the user and no password, for example
  `postgresql://budgetpilot@db.example.test:5432/budgetpilot`;
- the app is started other than from its image, for example with `node build`
  or `npm run dev`: only the image's start reads these files, so set the
  secret itself there.

The PostgreSQL and MySQL overlays shipped with BudgetPilot still take the
plain `DATABASE_PASSWORD`, because they also hand it to the database server
they start. `DATABASE_PASSWORD_FILE` is for a database server you run yourself.

With `BP_STRICT_SECRET_FILES=on`, each of these files is checked as described
below before it is read.

## Refusing to start on an exposed secret file

`.env` holds the three secrets above, and sometimes a database password. Every
start already writes a `budgetpilot.config.env_file_exposed` warning when other
accounts on the machine can read or write it. To refuse to start instead, set:

```dotenv
BP_STRICT_SECRET_FILES=on   # default: off, which only warns
```

With it on, the app checks `.env` in the directory it starts from, the
file named by `ENABLE_BANKING_PRIVATE_KEY_PATH` and each file named by a
[`_FILE` variable](#secrets-in-files), and refuses to start when:

- another account can change the file;
- every account can read the file, whoever owns it;
- the file belongs to the account the app runs as, and its group can read it;
- the file belongs to an account other than that one or root;
- the folder holding it, or any folder above it up to `/`, can be written by
  other accounts or belongs to another account than the app's or root, since
  either lets that account replace the file;
- the path goes through a symbolic link, since a link can point elsewhere
  between the check and the read: point the setting at the file itself;
- the file exists but cannot be inspected.

The message names each file, what is wrong, and the fix. On a host install,
run these as the account that starts the app:

```bash
chmod 600 .env
chmod 700 .     # or any mode where only you can write to the folder
```

**Under Docker**, the container never has a `.env` (Compose reads it on the
host), so only the bank-signing key is checked, and the app runs as user 65532. Give the file and its folder to that user:

```bash
sudo chown 65532 keys keys/enablebanking.pem && sudo chmod 600 keys/enablebanking.pem
```

A file Docker Compose mounts as a `secrets:` entry keeps the owner and mode it
has on the host, so the same command applies to it.

The rules follow OpenSSH's `StrictModes`, which checks a user's key files:
write access for other accounts is refused whoever owns the file, and so is a
file or folder owned by an account other than the app's or root. They are
stricter on reading, since OpenSSH judges files that are not secrets: a file
every account can read is refused even when root owns it. A file root owns
with group read is accepted, because that is how systemd hands a credential to
a service (`LoadCredential=`). A file reached through a symbolic link is
refused, and every folder up to `/` is checked, as OpenSSH does. A file under
`/tmp` is therefore refused, since every account can write to `/tmp`. This switch
contributes to ASVS `v5.0.0-13.3.2`, « Verify that access to secret assets
adheres to the principle of least privilege », without meeting it on its own:
it is off by default, and a secret passed as an environment variable has no
file to check.

## Exposing it beyond localhost

This is where most people get stuck, so read it before you try.

### `ORIGIN` has to be exact

`ORIGIN` must be the exact URL you type in the browser, protocol and port
included, no trailing slash. SvelteKit checks it against the `Origin` header
of every form submission as CSRF protection. If it doesn't match, login,
registration and every other form fail with `403 Cross-site POST form
submissions are forbidden`, while the pages themselves load fine.

Invitation links are built on `ORIGIN` too, never on the address a request
arrived with. If `ORIGIN` is unset, the admin page refuses to create an
invitation and says why.

Different port on the same machine: change `APP_PORT` and stop there.

```dotenv
APP_PORT=3001
```

The compose file computes `ORIGIN: ${ORIGIN:-http://localhost:${APP_PORT:-3000}}`,
so an unset `ORIGIN` follows the port you published and the two cannot drift
apart. This is why `.env.example` ships that line commented out.

Writing `ORIGIN` by hand opts you out of that. Your line wins over the default,
and the two must then move together, which is the mismatch this section exists
to explain. Set it only when localhost is not what you type: a LAN
address, a hostname, or anything behind a reverse proxy.

`APP_PORT` is the host-side port Docker publishes. The container always
listens on 3000 internally, that never changes.

### `PUBLIC_INSTANCE` and the session cookie

`PUBLIC_INSTANCE` is the switch for the `Secure` flag on the session cookie,
and it is fail-secure: unset, empty, `true` or a typo all leave it on. Only
the literal value `false` turns it off. `NODE_ENV` plays no part in the
decision.

One address never gets the flag, whatever the switch says: an `ORIGIN` that
is `http://` on `localhost`, `127.0.0.1` or `[::1]`. The browser sends that
cookie to its own machine only, and Safari before version 27 refuses a
`Secure` cookie there.

Anywhere else, browsers accept a `Secure` cookie only over HTTPS. They
refuse it over `http://192.168.1.42:3000` or `http://budget.lan`. On those, login appears to work and then bounces you
straight back to the login page, forever, because the cookie was never
stored.

So pick the line that matches how you reach the app:

**HTTPS behind a reverse proxy**, the right answer for anything beyond your
own machine:

```dotenv
ORIGIN=https://budget.example.com
PUBLIC_INSTANCE=true
```

The proxy terminates TLS and forwards to the container over plain HTTP.
There's a ready-made Caddy overlay in
[reverse proxy](./reverse-proxy.md), which gets you automatic
certificates in about three commands.

**Plain HTTP on your LAN**, at an address that isn't localhost:

```dotenv
ORIGIN=http://192.168.1.42:3000
PUBLIC_INSTANCE=false
```

This is the one case where dropping the flag is correct, and the only way to
make LAN access work at all. Session cookies then travel in clear text on
your network, so keep it to a network you trust and never to an
internet-reachable instance. The app logs a warning at startup while this is
active, on purpose.

**Localhost only**, the default: change nothing. `ORIGIN` stays
`http://localhost:3000` and `PUBLIC_INSTANCE` stays `true`. The `sys_startup`
line reads `"budgetpilot.config.public_instance":"local"`, with no warning.

**Or a tunnel.** With a Tailscale tailnet and its HTTPS certificates, set
`ORIGIN` to the `https://` address you open. With plain SSH port forwarding,
the browser still talks to localhost:

```bash
ssh -L 3000:localhost:3000 you@your-server
```

Then browse `http://localhost:3000` on your laptop, with `ORIGIN` left at
`http://localhost:3000` and `PUBLIC_INSTANCE` left alone.

Exposing this to the open internet is your call to make, but the honest
answer is that a self-hosted finance app belongs on your LAN or behind a
VPN. If you do expose it, use HTTPS, leave `PUBLIC_INSTANCE` at `true`, and
leave registration closed.

## Settings on the admin page

An administrator can change these settings in **Administration** >
**Settings**, with no restart:

| On the page                                                                                                                     | Variable                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account creation, Invitation validity, Minimum password length                                                                  | `REGISTRATION_MODE`, `INVITATION_TTL_HOURS`, `BP_PASSWORD_MIN_LENGTH`                                                                                                   |
| Currency of a new member                                                                                                        | `BP_DEFAULT_CURRENCY`                                                                                                                                                   |
| Two-factor authentication                                                                                                       | `BP_REQUIRE_TWO_FACTOR`                                                                                                                                                 |
| Session length, Sign out when inactive                                                                                          | `SESSION_TTL_DAYS`, `BP_SESSION_IDLE_TIMEOUT_HOURS`                                                                                                                     |
| Forgotten password by email                                                                                                     | `BP_PASSWORD_RESET_MAIL`                                                                                                                                                |
| Access changes by email                                                                                                         | `BP_SECURITY_MAIL`                                                                                                                                                      |
| Access confirmed for, Temporary password, Security history kept                                                                 | `BP_ACCESS_CONFIRMATION_MINUTES`, `BP_TEMPORARY_PASSWORD_HOURS`, `BP_SECURITY_EVENTS_RETENTION_DAYS`                                                                    |
| Exchange rates (ECB)                                                                                                            | `BP_EXCHANGE_RATES`                                                                                                                                                     |
| Prices of investments                                                                                                           | `BP_SECURITY_PRICES`                                                                                                                                                    |
| Prices of crypto (CoinGecko)                                                                                                    | `BP_CRYPTO_PRICES`                                                                                                                                                      |
| Browser, Email, ntfy, Gotify, Apprise                                                                                           | `BP_ALERT_BROWSER`, `BP_ALERT_MAIL`, `BP_ALERT_NTFY`, `BP_ALERT_GOTIFY`, `BP_ALERT_APPRISE`                                                                             |
| Access by token, Longest and Shortest life of a token, Tokens per member, Changes and Deletions per day, Wait before a deletion | `BP_API`, `BP_API_TOKEN_MAX_DAYS`, `BP_API_TOKEN_MIN_DAYS`, `BP_API_TOKENS_PER_MEMBER`, `BP_API_WRITES_PER_DAY`, `BP_API_DELETIONS_PER_DAY`, `BP_API_DELETE_DELAY_DAYS` |
| AI assistants                                                                                                                   | `BP_API_ASSISTANT`                                                                                                                                                      |
| API requests per minute, API requests at once                                                                                   | `BP_API_RATE_LIMIT_PER_MINUTE`, `BP_API_CONCURRENT_REQUESTS`                                                                                                            |
| Transactions in a statement, Size of a backup to restore                                                                        | `BP_IMPORT_MAX_ROWS`, `BP_BACKUP_MAX_MB`                                                                                                                                |
| Size of a receipt, Room per member                                                                                              | `BP_RECEIPT_MAX_MB`, `BP_RECEIPTS_MEMBER_QUOTA_MB`                                                                                                                      |
| Statement uploads, exports, columns, column mappings, days between transfer sides                                               | `IMPORT_RATE_LIMIT_MAX_ATTEMPTS`, `BP_EXPORTS_PER_15_MINUTES`, `CSV_MAX_COLUMNS`, `COLUMN_MAPPINGS_PER_USER`, `BP_TRANSFER_PAIR_WINDOW_DAYS`                            |

Every other setting stays in `.env`: secrets, the database, the address of the
site, the proxy, the logs, and the hosts the app may contact.

**When a setting is in both places**, `.env` wins and the page shows it as
**Set in .env**. A line that holds the default value does not count, because
`.env.example` shipped such lines until version 1.5. The exception is
`BP_REQUIRE_TWO_FACTOR`, whose line counts at any value, `off` included. To hand a setting back to
the page, remove its line and restart.

**To allow no change from the web**, set `BP_ADMIN_SETTINGS=off`. The values
changed on the page are then left aside, not deleted. Before you do so, copy to
`.env` the ones you want to keep. `BP_SECURITY_EVENTS_RETENTION_DAYS` needs it
most: back at 180 days, the next sign-in deletes the older lines for good. An
earlier version of the app ignores the page too: if you go back to one, its
shorter default lifetimes also end older sign-ins for good.

An instance that has accounts but no administrator creates no other account,
whatever these settings say. Since version 1.8, the last administrator can't
leave the other accounts behind.

Servers that share one database apply a change within a minute.

The settings that decide who gets in, and for how long, ask for the password
every time, and for the code when two-factor authentication is on:
`REGISTRATION_MODE`, `BP_PASSWORD_MIN_LENGTH`, `BP_REQUIRE_TWO_FACTOR`,
`SESSION_TTL_DAYS`, `BP_SESSION_IDLE_TIMEOUT_HOURS`,
`BP_ACCESS_CONFIRMATION_MINUTES`, `BP_TEMPORARY_PASSWORD_HOURS`,
`BP_PASSWORD_RESET_MAIL`, `BP_SECURITY_MAIL`, `BP_SECURITY_EVENTS_RETENTION_DAYS`,
`BP_API`, `BP_API_ASSISTANT` and `BP_API_TOKEN_MAX_DAYS`. The other settings accept a
[recent confirmation](#passwords-and-sessions). Each change is written to the
[log](logging.md#budgetpilotconfigsetting_changed) with the previous value.

The values are stored in the database, so a backup of the database holds them.
The backup a member downloads does not: on a new instance, set
`COLUMN_MAPPINGS_PER_USER` again before members with more mappings than the
default restore theirs.

## Who can create an account

```dotenv
REGISTRATION_MODE=admin_only   # default
```

- `admin_only`: `/register` requires the `BOOTSTRAP_TOKEN`. The first
  account created becomes an admin. After that, an already-logged-in admin
  can create more accounts, or generate single-use invitation links from the
  admin panel.
- `open`: anyone who can reach `/register` can create an account. With a
  [mail server](#mail), the account is created once the person enters
  the code sent to their address. Without one, only IP rate limiting protects
  the page. There is no CAPTCHA either way: fine for a machine only you can
  reach, a bad idea on a public URL.

The code is asked for in `open` mode only. The first account, an invitation and
an account an administrator creates need none. If the mail server stops working,
nobody can sign up in `open` mode until it works again: select
**Send a test** on the admin page to check it, or send invitations.

Any unrecognized value falls back to `admin_only`.

When an administrator opens account creation on the admin page and every
account is later deleted, the first new account still needs the
`BOOTSTRAP_TOKEN`: it becomes the administrator. Only `REGISTRATION_MODE=open`
in `.env` lifts that.

## Currency of a new member

A new member counts in euros. To start them in another currency, choose it in
**Administration** > **Settings**, or write its ISO 4217 code in `.env`, in
capitals:

```dotenv
BP_DEFAULT_CURRENCY=CHF
```

It applies to the first account of the app too, so set it before you create that
account.

A bank account created from a statement that states no currency opens in the
currency its member counts in. If the member already has an account for that
format, the statement goes there, in the currency of that account.

Two formats are read in euros although they state no currency. A Banque Populaire
statement is always in euros. A CSV exported by BudgetPilot before version 1.5 is
in euros too, unless it names one of the member's accounts or the member chooses
one: it then takes the currency of that account.

Members who already have an account keep their currency. Each member can change
theirs in **Settings** > **Preferences**: see
[currencies and exchange rates](./using/currencies.md). Restoring a backup made
before version 1.5, which does not say the member's currency, puts a member still on the
instance's currency back in euros.

A code the app does not know stops it at startup.

## Passwords and sessions

```dotenv
BP_PASSWORD_MIN_LENGTH=12          # shortest new password: 12 to 64 characters
PASSWORD_HASH_COST=12              # bcrypt cost: 12 to 15
SESSION_TTL_DAYS=30                # how long a sign-in lasts: 1 to 400 days
BP_SESSION_IDLE_TIMEOUT_HOURS=168  # how long a sign-in can go unused: 1 to 720 hours
BP_ACCESS_CONFIRMATION_MINUTES=15  # how long a confirmed access lasts: 1 to 120 minutes
INVITATION_TTL_HOURS=72            # how long an invitation link stays valid: 1 to 720 hours
BP_TEMPORARY_PASSWORD_HOURS=24     # how long a temporary password can be used: 1 to 168 hours
BP_PASSWORD_RESET_MAIL=on          # a forgotten password is chosen again by email: on or off
BP_SECURITY_MAIL=on                # a change of how an account signs in is told by email: on or off
```

A value outside its range stops the app at startup with a message naming the
setting, the range and the default. It is never adjusted to the nearest
allowed value. A value other than the default is always the one in force; at the
default, an administrator can change it [on the admin page](#settings-on-the-admin-page).

**`BP_PASSWORD_MIN_LENGTH`** is the shortest password a member can choose. It
applies when a password is set or changed: passwords already in use keep
working. Set 15 where members do not use two-factor authentication: NIST SP
800-63B-4 asks for 15 characters when the password is the only factor. The app
refuses a value under 12 or over 64. Every password a member chooses is also
compared with a list of common ones, which has nothing to configure
([rules](./reference/account.md#password)).

**`PASSWORD_HASH_COST`** sets how much work storing and checking a password
takes. Each step doubles it: one hash took 160 ms at 12 and 1.3 s at 15 on a
desktop processor (measured 2026-10-07). 12 is above the minimum of 10 that the
OWASP Password Storage Cheat Sheet and ASVS 5.0.0 Appendix C give for bcrypt.
The ceiling is 15 because every sign-in pays the cost, so a higher value lets
anyone who can reach the sign-in form keep the server busy. A raised cost
applies to passwords set or changed afterwards; existing passwords keep the
cost they were stored with.

**`SESSION_TTL_DAYS`** is the absolute lifetime of a sign-in: when it ends, the
user signs in again, however active they were. The ceiling is 400 days because
Chrome and Firefox keep a cookie for at most 400 days whatever the server asks,
the limit the IETF cookie specification draft asks every browser to apply
(`draft-ietf-httpbis-rfc6265bis-22`, section 5.5). A longer lifetime would
mostly keep a copied cookie usable. The lifetime counts from each sign-in with
the value in force: lowering it ends every sign-in older than the new value, at
the next start for `.env` and at once from the admin page. Raising it applies in full to sign-ins made afterwards; a
browser keeps the cookie of an earlier one only as long as the value in force
when it was issued, so its user signs in again then.

**`BP_SESSION_IDLE_TIMEOUT_HOURS`** ends a sign-in that goes unused for that
many hours, even when its lifetime has time left. At the default of 168 hours
(7 days), someone who uses the app every week signs in about once a month, and
a sign-in left open on another device ends a week after its last use. The
sign-in page then tells the user they were signed out after a period of
inactivity.

The app records a use at most once an hour, or once every twelfth of the
timeout when that is shorter (every 5 minutes at 1 hour), so a page load is not
a database write. A sign-in can therefore end up to that interval early, never
late. The ceiling is 720 hours (30 days), the default lifetime: a longer
timeout would never end a sign-in before `SESSION_TTL_DAYS` does at its
default.

Each sign-in stores the moment it stops working, and only a use moves that
moment later, so a sign-in that has stopped stays stopped: raising the timeout
or the lifetime afterwards, or going back to an earlier version, does not bring
it back. Lowering either takes effect for every sign-in, at the next start for
`.env` and at once from the admin page.
Changing the password ends every other sign-in of the account for good, used or
not.

These rules read the server's clock, so keep it synchronized (NTP): a clock set
back, as on a device without a clock battery before it syncs, can let a request
in that window extend a sign-in that had already ended. Several instances on one
database need clocks that agree, for the same reason.

**`BP_ACCESS_CONFIRMATION_MINUTES`** is how long a session can log out others
without asking again. The first time, Settings asks for the password or, with
two-factor authentication on, a code from the authenticator app. The time is
counted from that confirmation: logging a session out does not extend it. It
also covers the settings of the admin page that do not decide who gets in, and
no other action, belongs to one session, and ends as soon as that
session saves any other confirmed change, such as a new password. While it lasts,
anyone holding that session's cookie can log the user out everywhere, so a
shorter value is safer. Lowering it takes effect at the next start for `.env`,
and at once from the admin page. The ceiling
of 120 minutes is the time GitHub gives the same confirmation.

**What NIST SP 800-63B-4 asks.** A sign-in should last « no more than 30
days » for a password alone, and « no more than 24 hours », with an inactivity
timeout of « no more than 1 hour », once a second factor is in use. Both
defaults apply to every account, with or without two-factor authentication,
as ruled in [#919](https://github.com/NonoHM/budgetpilot/issues/919): the app
initiates no payment; changing the password from Settings, turning two-factor
authentication on or off, deleting the account, restoring a backup, and an
administrator changing a role, deleting a user or resetting a password each ask again for the
password, and for the code when two-factor authentication is on, every time;
ending other sessions from Settings, or changing an everyday setting on the
admin page, asks again for the password or a code, then not for 15 minutes by
default; changing on that page who gets in and for how long asks every time; the lifetime
stays bounded; and the inactivity timeout ends a forgotten sign-in. Four other
actions that change security state do not ask again yet, the forced password
change among them ([#880](https://github.com/NonoHM/budgetpilot/issues/880)). That is the
justification `ASVS v5.0.0-7.1.1` asks for,
« justification for any deviations from NIST SP 800-63B re-authentication
requirements ». To apply NIST's two-factor figures to every account, set
`SESSION_TTL_DAYS=1` and `BP_SESSION_IDLE_TIMEOUT_HOURS=1`.

**`INVITATION_TTL_HOURS`** bounds how long an invitation link works. Anyone
holding the link can create an account with it, so it stays short. The ceiling,
720 hours (30 days), is the longest validity NIST SP 800-63B-4 gives a recovery
code, for one sent by post abroad.

**`BP_TEMPORARY_PASSWORD_HOURS`** bounds how long the temporary password of a
[reset](./using/admin.md#resetting-a-password-or-deleting-an-account) can be used
to sign in. It works once: two minutes after its first sign-in, it is refused.
A new value applies to the next reset.

**`BP_PASSWORD_RESET_MAIL`** lets a member who forgot their password receive a
link by email to choose a new one. It needs [a mail server](#mail) and `ORIGIN`,
the address the link is built on. Without them, or at `off`, the sign-in page
says to ask an administrator. The link works once, for one hour, and changing the
password in any way ends it. Whoever reads the mailbox can then open the account,
unless it uses two-factor authentication, which a link never turns off. The app
never checked that an account's address exists or belongs to its member: look at
the list in **Admin** before you set a mail server up.

**`BP_SECURITY_MAIL`** sends a member a short email when their password or their
two-factor authentication changes, whoever changed it, and when their account is
signed in to from a new browser. It needs [a mail server](#mail). The email has
no link. A change never waits for it, and an email that could not leave is not
sent again. A browser counts as new when the
[recent security activity](#recent-security-activity) has no sign-in from the same
browser and system, so a short `BP_SECURITY_EVENTS_RETENTION_DAYS` means more of
these emails. Turned off in **Admin**, it sends every administrator one last email
that says so.

Two-factor authentication (TOTP) is turned on by each user, in Settings, unless
you [require it](#require-two-factor-authentication). No admin action exists to disable someone else's second factor,
deliberately, so keep your recovery codes.

## Require two-factor authentication

```dotenv
BP_REQUIRE_TWO_FACTOR=off   # who must use it: off, admins or everyone
```

- `off`: each member chooses. This is the default.
- `admins`: every administrator must use it.
- `everyone`: every account must use it.

To change it without a restart, use **Administration** > **Settings** >
**Two-factor authentication**. The page asks you to turn two-factor on for your
own account first, then says how many accounts and access tokens the change
holds back.

An account that must use two-factor and does not have it yet:

- can still sign in, and is taken to a page that sets it up. It reaches nothing
  else until that is done. Someone already signed in is taken there at their next
  page.
- has its access tokens refused until then. Turning two-factor on revokes them,
  so the member creates new ones afterwards.
- still receives its alerts.

A member who has two-factor can no longer turn it off, only replace it with
another app or phone. With several servers on one database, a change made on the page
reaches the others within a minute.

**Before you require it**, tell your members to keep their
[recovery codes](./using/two-factor.md#save-your-recovery-codes). For someone
who loses both the phone and the codes, there is a
[command to run on the server](./troubleshooting.md#i-lost-my-two-factor-device).

**If nobody can get in**, for example because the server's clock is wrong and
every code is refused, set `BP_REQUIRE_TWO_FACTOR=off` in `.env` and restart.
This lifts the requirement. It does not turn two-factor off for the accounts that
have it: fix the clock, or run the command above.

With `BP_ADMIN_SETTINGS=off`, a requirement set on the page stops applying. Write
it in `.env` to keep it.

## Recent security activity

`BP_SECURITY_EVENTS_RETENTION_DAYS` is **optional**: leave it out and you get 180, or what an administrator chose on
the admin page. It sets how many days each member's **Recent security activity** list in
Settings keeps a line: sign-ins, wrong passwords and codes, recovery codes
used, two-factor and password changes, access tokens created or revoked, sessions ended from Settings, and alerts sent outside the app turned on. Older lines are
deleted from the database at the next sign-in on the instance, and never shown.

Each line holds a kind, a time, the browser and system the request came from,
and the network of its address: the first three numbers of an IPv4 address
(`/24`), the first 48 bits of an IPv6 one (`/48`). The full address, the text the
browser sent and the codes typed are never stored. If the app runs behind a
reverse proxy, set [`TRUSTED_PROXIES`](reverse-proxy.md). Otherwise the lines
show no address, or the proxy's address. The lines are not in a backup, and a
restore leaves them alone. They are a view for the member; the log the server
writes (`docs/logging.md`) is the record.

The ceiling is 365: a year is the upper end of the six months to one year the
CNIL recommends for security records. A value outside 1 to 365 stops the app at
startup, and a value other than 180 is noted in the startup log.

## How attempts are counted per address

```dotenv
BP_RATE_LIMIT_IPV6_PREFIX=56   # default: one IPv6 /56 is one client, 32 to 64
```

Failed sign-ins, two-factor codes, registrations, invitation links, bank
connections and imports are each limited per address in a sliding 15-minute
window, and all but registrations and invitation links also per account or
per sign-in. An IPv4 address counts as one client. An IPv6
address counts by its first 56 bits (one reached through the NAT64 prefix
`64:ff9b::/96` counts as its IPv4 address), because an internet provider gives each
customer a whole block of IPv6 addresses rather than one: RIPE-690, the
European operators' recommendation, advises a /56 for a home and a /48 for a
business, and a phone network gives each phone its own /64. Counted one address
at a time, one customer could change address before every attempt and never
reach the limit.

Everyone inside one /56 shares that budget, as everyone behind one home router
shares one IPv4 address. A person who fails to sign in five times locks the sign-in
address limit for the others in the block for up to 15 minutes; the limit on
each account is separate and still applies.

Behind a proxy you trust, a visitor's own address can fail to reach the app, and
every such visitor then arrives under the proxy's. Passwords and authenticator
codes are then limited per account only, because one stranger could otherwise
block everyone's sign-in. The other limits still count the shared address.
[Visitors who share one address](reverse-proxy.md#visitors-who-share-one-address)
says when it happens and how to fix it.

- Lower it to `48` if your users connect from businesses, which may hold a
  whole /48: at 56, each /56 inside a /48 is a separate client.
- Raise it to `64` if many of your users connect from phones and you would
  rather not have strangers on one carrier share a budget. A home with a /56
  then has 256 budgets instead of one.

Outside 32 to 64 the app refuses to start. Above 64, one customer would hold
more than one budget again.

## Database

BudgetPilot runs on SQLite, PostgreSQL, or MySQL/MariaDB. Two variables
configure all three, and there is nothing else to set.

```dotenv
DATABASE_PROVIDER=sqlite
DATABASE_URL="file:./dev.db"
```

`DATABASE_PROVIDER` accepts `sqlite`, `postgresql` (or `postgres`), and
`mysql` (or `mariadb`). Leave it unset and you get SQLite, which is the
recommended setup: it needs no server, and the whole database is one file you
can copy. Under Docker, both variables come from your `.env`. Set neither and
the compose files default `DATABASE_URL` to `file:/data/budgetpilot.db`, which lives
in the `budgetpilot_data` volume.

An unrecognized value stops the app at startup rather than falling back to
SQLite. Falling back would start you against an empty local file while your
real database sat untouched, and every screen would report no data.

To use PostgreSQL:

```dotenv
DATABASE_PROVIDER=postgresql
DATABASE_URL="postgresql://budgetpilot:yourpassword@db:5432/budgetpilot"
```

To use MySQL or MariaDB:

```dotenv
DATABASE_PROVIDER=mysql
DATABASE_URL="mysql://budgetpilot:yourpassword@db:3306/budgetpilot"
```

`mysql://` is the canonical form and the one to write, for MariaDB as much
as for MySQL: they are one engine as far as the app is concerned. A
`mariadb://` URL is accepted too and normalized internally, so an operator
who sets `DATABASE_PROVIDER=mariadb` and writes the matching scheme gets a
working stack rather than a startup error naming neither variable. The two
schemes are equivalent; the examples here are the documented form.

The scheme and the provider have to agree. `postgresql://` (or `postgres://`)
goes with `postgresql`, `mysql://` (or `mariadb://`) with `mysql`. A mismatch
stops the app at startup, because the alternative is connecting to a database
you didn't mean and finding out later.

Create the database and its user yourself before first boot. BudgetPilot
applies its own schema on every start, but it never creates the database.

Don't want to run a server yourself? There are two optional Compose overlays
that start one for you, alongside the app and unpublished to the host:
[using PostgreSQL or MySQL](./database-providers.md). Adding the overlay sets
both variables for you, so you leave them out of `.env` entirely. Its
`DATABASE_PASSWORD` is the only value you supply.

Two things to know before you pick a server engine:

- Migrating an existing SQLite install to PostgreSQL or MySQL is not
  automatic. Export your data from Settings first, start the new instance
  empty, then import the file.
- Account emails must be ASCII. MySQL and MariaDB compare emails without
  regard to accents, so "café@example.com" and "cafe@example.com" would be
  the same account there and two different ones on SQLite and PostgreSQL.
  Requiring ASCII keeps one answer on every engine. This applies when an
  account is created or invited; an account registered with a non-ASCII
  address before this rule can still sign in.

### The copy made before an update

With Docker and SQLite, the container copies the database before an update
changes it, so that you can
[go back to the previous version](./operations.md#the-copy-made-before-an-update).

| Setting               | Accepted    | Default | What it does                                                                                                                                        |
| --------------------- | ----------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BP_UPDATE_COPY`      | `on`, `off` | `on`    | `off` makes no copy and deletes the last one, unless its update is unfinished. Only your own [backup](./operations.md#backups) then brings you back |
| `BP_UPDATE_COPY_DAYS` | 1 to 30     | `7`     | Days the copy is kept once the update is done. Until then, it holds what members have deleted since                                                 |

### Which engine to choose

Pick SQLite unless you have a reason not to. It is the default, it is what
most installs run, and for a household-sized budget it is faster than a
network round trip to a server.

Choose PostgreSQL or MySQL when you already run one, when you keep your
database on separate storage from your application, or when your backup
tooling is built around a database server. [Using PostgreSQL or
MySQL](./database-providers.md) walks through both, including what switching
an existing install actually costs.

## Writing a limit

Every setting that takes a whole number (the
[reference](configuration-reference.md) gives each one's range) is written
with the digits 0 to 9 and nothing else, and must sit inside its range.

Any other spelling stops the app at startup, with a message naming the
variable: `0x10`, `1e2`, `12.0`, `+5` and `1_000` are all refused rather than
read as a number you did not write. Spaces around the number are ignored, and
an empty value is the same as leaving the variable out.

## How many columns a statement may have

`CSV_MAX_COLUMNS` is **optional**: leave it out and you get 512. It bounds how
many columns an imported statement may declare, checked before anything else
reads the file.

**It is not there because a wide file is slow to read.** It is not. Measured
against the widest shapes the 256 KB limit allows: 100 columns over 1000 rows
parses in 37 milliseconds, and 27,000 columns in a single row parses in 28. The
size limit already bounds the work.

It is there for the screen that lets you say which column holds your dates,
your labels and your amounts. That screen draws one card per column and shows
three real values inside each, so its cost is per column rather than per byte.
27,000 columns in one row fits comfortably inside the size limit and would ask
that screen for 27,000 cards and 81,000 values.

512 is about thirteen times the widest thing anyone actually exports: a bank
statement carries around fifteen columns, an accounting package around forty.
Set it lower than 40 and the startup log says so, because at that point you are
refusing files this app should be able to read.

A value above 4096 is refused at startup rather than quietly reduced, for the
same reason as the two limits below: **a limit you set should be the limit that
runs.**

## How many column mappings one account may keep

`COLUMN_MAPPINGS_PER_USER` is **optional**: leave it out and you get 50.

When you tell BudgetPilot which column of a statement holds your dates, your
labels and your amounts, it remembers that answer so the next statement with the
same columns imports without asking. One answer is kept per distinct set of
column names.

50 is generous on purpose. Five banks with three format changes each is fifteen.

**Nothing forgets a remembered answer on its own.** You remove one in
**Settings** > **Data** > **Remembered columns** (see
[Forget a remembered answer](./using/imports.md#forget-a-remembered-answer)). Restoring a backup
replaces your answers with the backup's, and deleting your account removes them
with it. Nothing else does, so this limit is what bounds a table that every new
set of column names grows.

Reaching it is refused rather than solved by quietly forgetting your oldest
answer: forgetting one would mean your regular bank stops being recognised
because you once imported twenty odd files, which is a worse surprise than being
told the limit was reached.

If you do reach it, the statement still imports. The import page says its
columns were not remembered and links to Settings, where you can remove an
answer you no longer need.

## How far apart the two sides of a transfer may be

`BP_TRANSFER_PAIR_WINDOW_DAYS` is **optional**: leave it out and you get 5. It
sets how many days apart the outgoing and incoming sides of a transfer between
two of your own accounts may be dated and still be proposed as a pair on the
transactions page. A pair is only proposed, never linked without a click.

5 covers a transfer made on a Friday and credited the following Wednesday. Set
it to 1 to propose only pairs dated at most a day apart. The ceiling is 31: past
a month, a monthly saving of the same amount meets its own previous month, so
each side has two candidates and nothing is proposed. A value outside 1 to 31
stops the app at startup, and a value other than 5 is noted in the startup log.

## How many uploads one account may make

`IMPORT_RATE_LIMIT_MAX_ATTEMPTS` is **optional**: leave it out and you get 60.
It bounds how many uploads the import pages accept per account, and per
address, in 15 minutes. Past that, the import page says there were too many
attempts and to try again in a few minutes.

60 clears any batch a person uploads by hand. A household importing a year of
monthly statements across three accounts sends about three dozen files in one
sitting. Set it lower than 36 and the startup log says so, because at that
point you are refusing an ordinary sitting.

**240 is a hard ceiling and a higher value stops the app at startup** rather
than being quietly reduced. Retrying an import gains an attacker nothing
secret: every import page needs a session, and a refusal says nothing about
anyone else's data. What a retry buys is server time. With
[the spreadsheet limit](#upload-size) at its own ceiling, opening one
spreadsheet holds the server for about a second, and nothing else is answered
meanwhile. At 240 uploads per 15 minutes, one account can then hold the server
for about a quarter of that time. Much higher, and one account could hold it
for the whole window.

Any value other than 60 is named in the startup log, alongside the default.

## How many exports one member can make

`BP_EXPORTS_PER_15_MINUTES` is **optional**: leave it out and you get 30. It
counts every file of transactions and the full backup together, for each member.
Past it, the export says to try again in a few minutes.

An export reads the member's whole history. With 20,000 transactions it holds the
server for one to two seconds, longer behind a regular-expression search, and
nobody else is answered meanwhile. A PDF of 10,000 lines, the most it can hold,
takes three to five seconds and about 300 MB of memory. The server draws one at a
time, and answers others while it draws. **120 is a hard ceiling and a higher value stops
the app at startup**: at 120, one member can already keep the server busy for about
a fifth of the time.

## The API

Members can read their own account from a script, add to it and delete from it, with an access
token they create in **Settings**. See
[Use your account from a script](./using/api-access.md) for the steps, and the [API reference](./reference/api.md) for every route.

**There is nothing to set up.** Until a member creates a token, the API answers
`401` to everything. Each setting below is optional:

| Variable                       | Values                   | Default | What it does                                                                                                                                                              |
| ------------------------------ | ------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BP_API`                       | `on`, `read_only`, `off` | `on`    | `read_only` refuses every change. `off` closes the API, removes **API access** from Settings, and stops the tokens already made                                           |
| `BP_API_ASSISTANT`             | `on`, `read_only`, `off` | `on`    | What [AI assistants](./using/ai-assistant.md) can do, never more than `BP_API` and their token allow. `read_only` refuses their changes, `off` refuses all their requests |
| `BP_API_TOKEN_MAX_DAYS`        | 1 to 3650                | `365`   | The longest a token works, counted from its creation                                                                                                                      |
| `BP_API_TOKEN_MIN_DAYS`        | 1 to 365                 | `1`     | The shortest life a member can choose                                                                                                                                     |
| `BP_API_TOKENS_PER_MEMBER`     | 1 to 100                 | `20`    | How many tokens a member can have at once                                                                                                                                 |
| `BP_API_RATE_LIMIT_PER_MINUTE` | 1 to 600                 | `60`    | How many requests a member can make in a minute, all their tokens together                                                                                                |
| `BP_API_CONCURRENT_REQUESTS`   | 1 to 20                  | `3`     | How many of them can run at the same time                                                                                                                                 |
| `BP_API_WRITES_PER_DAY`        | 1 to 10000               | `200`   | How many changes a member's tokens can make in 24 hours, counted from the first, all together                                                                             |
| `BP_API_DELETIONS_PER_DAY`     | 1 to 1000                | `50`    | How many deletions a member's tokens can ask for in 24 hours, all together                                                                                                |
| `BP_API_DELETE_DELAY_DAYS`     | 1 to 30                  | `7`     | How many days a deletion waits, while the member can still keep what it names                                                                                             |

An administrator can change them [on the admin page](#settings-on-the-admin-page).
To fix one, add it to `.env`, then run `docker compose up -d`. For example, for
tokens of three months at most:

```sh
BP_API_TOKEN_MAX_DAYS=90
```

### Shortening or closing

- **`BP_API=read_only` keeps the API for reading.** Every request that would
  change an account answers `403`, whatever its token allows, and a new token
  offers reading alone. The tokens are kept: with the API back to `on`, they can
  make changes again. What they asked to delete is kept: the requests are
  dropped within the hour. Versions before 1.7 do not know this value: `.env` stops
  them at startup, and one saved on the admin page is ignored, so the API is
  back to `on`.
- **`BP_API_ASSISTANT` applies to BudgetPilot's MCP server**, at the next request.
  Turned back on, the member restarts their assistant to get its tools again.
  - The server names itself in the `User-Agent` of each request. Another program
    with the same token is not stopped, nor is an assistant behind a proxy that
    rewrites this header. To stop them too, use `BP_API`, or have the member
    revoke the token.
  - A deletion an assistant already asked for still goes ahead on its day, unless
    its member keeps what it names. To drop those that wait, scripts' included,
    set `BP_API` to `read_only`: they are dropped within the hour.
- **A shorter longest life applies at once, to every token.** One already older
  than the new value stops working, and its member sees it as expired. A token
  created a week ago for a year ends 90 days after its creation.
- **A longer one never goes past the day the member chose.** A token that a
  shorter value had ended works again until then, unless it was revoked since.
- **`BP_API=off` does not delete the tokens.** Turn the API back on, and those
  that have not expired work again. To end them for good, their member revokes
  them first. What they asked to delete is kept: the requests are
  dropped within the hour. Turn the API back on sooner, and they may still be waiting.
- **Another wait before a deletion** counts for the requests to come. One already
  made keeps its day.
- **Fewer tokens for each member** stops new ones only. Those above the limit keep
  working until they end.

### Choosing the limits

60 requests read 12,000 transactions a minute, at 200 a page. A dashboard that
refreshes once a minute uses one or two. Past a limit, the API answers `429` and
says how many seconds to wait. These counters are in memory, so a restart sets
them back to zero.

200 changes a day leave room for a script that adds each purchase, and keep a
leaked token from filling an account overnight. Raise it before moving a history
from another app. This count is in the database, so a restart keeps it.

50 deletions a day are few enough for a member to read the list. However high
the limits, 10,000 at most wait for one member. The wait gives
them time to see it, and after an absence they have a day at least from the first time they open the app. A member can
create a token that skips the wait. It counts in the same limit.

A value outside its range stops the app at startup, and the message names it. So
does a shortest life above the longest.

## Backup size

`BP_BACKUP_MAX_MB` is the largest backup a member can restore, receipts aside.
It is **optional**: leave it out and you get 20, which holds about 40,000
transactions. If a member's own backup is refused as too large, raise it here or
in **Administration** > **Settings**.

**40 is a hard ceiling and a higher value stops the app at startup.** A backup
of 40 MB, about 80,000 transactions, takes about 30 seconds and up to 2 GB of
memory to restore. Two restores at the same time take twice that memory, so
check what the server has free before you raise the limit. On SQLite, nobody else
is answered while a restore runs.

The app also needs `BODY_SIZE_LIMIT` to let the file through. The image and the
Compose files leave room for 40 MB. If yours is lower, it decides, and the admin
page offers no size above it. A reverse proxy can have a limit of its own, such
as `client_max_body_size` in nginx, which is 1 MB unless you change it.

`BACKUP_MAX_JSON_NODES` is **optional**: leave it out and you get 2,000,000,
which is the measured default. It bounds how many separate entries a backup
file may contain, checked before the file is opened.

It exists because the size of a backup does not tell you what it costs to
open. A 20 MB file holding a real history of 40,559 transactions takes about
132 MB of memory and a tenth of a second. A 20 MB file crafted to hold as
many empty entries as possible takes **801 MB**, and the check that would
reject it as not-a-backup only runs after that memory has been spent. So the
app counts the entries first, which takes 28 ms, and refuses before opening.

2,000,000 is a little over twice the most this app can itself put in a
backup, which is 888,888 entries at the 20 MB limit. It also covers a backup of
40 MB, which holds at most 1,777,777. That headroom is the
point: **the app must always be able to restore a file it produced.** Set it
lower and you risk your own backups being refused, with a message saying the
file is too complex rather than that a limit was lowered. The startup log
says so too if you set it below that figure.

**4,000,000 is a hard ceiling and a higher value stops the app at startup**
rather than being quietly reduced. At 4,000,000 the worst case is about
214 MB to open one backup, against 107 MB at the default. Refused rather
than clamped for the same reason as the spreadsheet limit above: a limit
that silently reduces your value leaves your restore failing for a reason
your own configuration says should not apply.

One thing it does not cover, said plainly rather than left to be discovered:
a backup that is one enormous piece of text rather than many entries has one
entry, so this limit is silent about it. That case is cheap (20 MB of text
costs 20 MB) and `BP_BACKUP_MAX_MB` is what bounds it. The two work together:
one bounds size, the other bounds structure.

## Logging

The server writes one JSON object per line to standard output. [Logs](./logging.md)
lists every event and field, where the log goes and how long it is kept.

| Variable          | Values                  | Default | If you change it                                                                                                                                                                                                |
| ----------------- | ----------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BP_LOG_LEVEL`    | `debug`, `info`, `warn` | `info`  | Lines below that severity are not written. There is no level above `warn`, and `sys_startup`, `sys_monitor_disabled`, `sys_crash` and every `budgetpilot.config.*` event are `WARN`, so they are always written |
| `BP_SECURITY_LOG` | `on`, `off`             | `on`    | `off` drops the authentication, authorization-failure and control-bypass events, and every start writes a `sys_monitor_disabled` line saying so. [Logs](./logging.md) lists which events those are              |

Any other value stops the server at start, naming the allowed values. A value
other than the default is written in the startup log.

## Exchange rates

Once any account, base currency or record uses a currency other than EUR, the
app downloads the European Central Bank's euro reference rates. It fetches
them at start, every six hours, and when a member opens **Exchange rates**, at
most once an hour. An install where everything is in EUR makes no request.

| Variable            | Values       | Default | If you change it                                                                                                         |
| ------------------- | ------------ | ------- | ------------------------------------------------------------------------------------------------------------------------ |
| `BP_EXCHANGE_RATES` | `ecb`, `off` | `ecb`   | `off` makes no request to the ECB. Members type each rate in **Settings** > **Preferences** > **Exchange rates** instead |

What the request sends and reads:

- It goes to `https://www.ecb.europa.eu` only, over HTTPS, and follows no
  redirect to another host. It sends no cookie, account or member data.
- Each request downloads a whole file holding every currency, so it does not
  reveal which currencies your members use. That a request happens at all
  shows that a currency other than EUR is in use, and one made after a member
  opens Exchange rates shows when someone was active.
- The first run downloads the full history file (about 8 MB) when a record
  is older than 90 days; later runs download a file of 2 to 70 KB.
- A rate a member types is never replaced by a downloaded one.

Totals are in each member's base currency. An amount in another currency is
converted at the rate of its own date. When no rate covers that date, the
amount is left out of the total, and the screen counts what it left out and
links to **Exchange rates**.

If the server cannot reach the ECB (a firewall, no internet), each attempt
writes one `budgetpilot.rates.fetch` line to the log and the app keeps the
rates it already has. A downloaded rate is used for at most 7 days past its
date; after that, Exchange rates shows no rate for that currency until a
member types one or the download works again. The ECB publishes about 30
currencies; for any other, members type the rate.

On a server with no internet access, set `BP_EXCHANGE_RATES=off`. The app then
makes no request, and members type every rate they need. Left on `ecb`, the
app tries the download at every start and every six hours, and writes a
failed `budgetpilot.rates.fetch` line each time.

Any value other than `ecb` or `off` stops the server at start.

## Prices of investments

A member can give a position of an investment account the code of its security, or pick
its cryptocurrency. The app then reads its price every day, instead of the member typing
it. This is off until you pick a source, here or in **Administration** > **Settings** >
**Rates and prices**. Securities and cryptocurrencies each have their own setting, and
both can be on.

| Variable               | Values                  | Default | If you change it                                                                                                                 |
| ---------------------- | ----------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `BP_SECURITY_PRICES`   | `off`, `yahoo`, `eodhd` | `off`   | The app reads the prices of the positions that have a code from Yahoo Finance or from EODHD                                      |
| `BP_EODHD_API_KEY`     | the key of your account | none    | Needed by `eodhd`. Or give the path of a [file](#secrets-in-files) in `BP_EODHD_API_KEY_FILE`                                    |
| `BP_CRYPTO_PRICES`     | `off`, `coingecko`      | `off`   | The app reads the prices of cryptocurrencies from CoinGecko                                                                      |
| `BP_COINGECKO_API_KEY` | the key of your account | none    | Optional: CoinGecko takes more requests a minute. Or give the path of a [file](#secrets-in-files) in `BP_COINGECKO_API_KEY_FILE` |

Read the terms of the source before you turn it on. You accept them, not the app:

- **Yahoo Finance** needs no key. Its
  [terms](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) forbid
  collecting data by automated means without its written permission. It publishes no
  supported service for this, so it can stop answering at any time.
- **EODHD** needs an account and its key. At the end of 2026 the free plan allowed 20
  requests a day, for private use. Its
  [terms](https://eodhd.com/financial-apis/terms-conditions) say who may see the data:
  check them before you share the instance with other people.
- **CoinGecko** needs no key. At the end of 2026 it took about five requests a minute from
  one address without one, and 100 with a free Demo key, which it asks for when an app reads
  prices on a schedule. Its [terms](https://www.coingecko.com/en/api_terms) want
  « Powered by CoinGecko » on screen and prices less than 24 hours old: the app shows the
  words, and reads the prices twice a day.

What the requests send and read:

- They go to `https://query1.finance.yahoo.com`, `https://eodhd.com` or
  `https://api.coingecko.com` only, and follow no redirect to another host.
- They hold the code of one security, or the text a member typed to find it, which has
  to look like a code. A request to CoinGecko holds up to 100 codes. EODHD and CoinGecko
  also get your key. The source sees your server's
  address. It never gets a quantity, an amount, a name, a member or a cookie.
- A code held by several members is asked for once. The source can still tell which
  securities someone on your server holds.
- The app checks every hour and asks for each code once a day, counted in UTC, and for a cryptocurrency once each half-day. When the
  source stops answering, it tries again an hour later, after the codes that still wait.
- With EODHD's free plan, 20 requests a day are for everyone on your server: 20 codes at
  most, and fewer on a day when members look for new ones, which takes up to two
  requests each.

A new price is left aside, and the position says why, when the code is not found, when
the currency changed, when the price rose by half or fell by a third or more since the last one, or when
there is no exchange rate for it. For a cryptocurrency, the price has to be five times
higher or lower. If the source does not answer, the last prices stay.
Each run writes one `budgetpilot.prices.fetch` line to the
[log](logging.md#budgetpilotpricesfetch), without the codes.

With `off`, the app makes no request. Positions keep their code and their last price,
and members type prices again. If you pick another source, members look for the code of
each position again, because each source has its own codes.

CoinGecko is asked for prices in euros. An account in another currency converts them at the
exchange rate of the day.

In `.env`, any other value stops the server at start, and so does `eodhd` without a key.
If you picked EODHD on the admin page and the key is gone, the server starts and reads no
price.

## Alerts in the browser

Each member can have their [alerts](./using/alerts.md#get-notifications) shown as
notifications of their browser. There is nothing to set up, but browsers allow it
only over HTTPS (or on `localhost`). Nothing is sent until a member turns it on.

| Variable                   | Values                      | Default        | If you change it                                           |
| -------------------------- | --------------------------- | -------------- | ---------------------------------------------------------- |
| `BP_ALERT_BROWSER`         | `on` or `off`               | `on`           | `off` hides the choice and stops every message             |
| `BP_ALERT_BROWSER_ORIGINS` | origins separated by commas | the four below | Notifications go to the services you list, and to no other |

Each browser is reached through its maker's own service, so the server needs to
reach them over HTTPS:

| Service                                     | Browsers                     |
| ------------------------------------------- | ---------------------------- |
| `https://fcm.googleapis.com`                | Chrome, Brave, Opera         |
| `https://updates.push.services.mozilla.com` | Firefox                      |
| `https://*.push.apple.com`                  | Safari, every iPhone browser |
| `https://*.notify.windows.com`              | Edge                         |

`*` stands for every name under a host. To leave one maker out, list the others.

What the server sends:

- It goes to a listed service only, and follows no redirect. The address comes
  from the browser, so one on another host is refused.
- The message is encrypted for that one browser. The service sees that a message
  goes to it, its size, the time and your server's IP address, not what it says.
- One request an hour per browser and per running server, and one when a server
  starts, only when there is a new alert.

The key browsers know this server by is derived from `TOTP_ENCRYPTION_KEY`. With
another key, members turn their notifications on again.

`BP_ALERT_BROWSER=off` keeps what members turned on, so `on` starts it again, from
the alerts that are new by then. An administrator can also change it
[on the admin page](#settings-on-the-admin-page). Any other value, or a list that cannot be read, stops the server at start.

## Alerts by email

Once a [mail server](#mail) is set, each member can have their
[alerts by email](./using/alerts.md#get-alerts-by-email). Nothing is sent until a
member asks for it and enters the code sent to that address.

| Variable        | Values        | Default | If you change it                               |
| --------------- | ------------- | ------- | ---------------------------------------------- |
| `BP_ALERT_MAIL` | `on` or `off` | `on`    | `off` hides the choice and stops every message |

What the server sends:

- A code of 6 digits, to the address to confirm. An address other than the one of the
  account also takes the member's password.
- One message an hour per member and per running server, and one when a server
  starts, only when there is a new alert. It says how many are new. With **Alert
  details**, it adds what each one is, with a link to the app when `ORIGIN` is
  set. BudgetPilot adds no amount.

One member or one network can ask for 5 codes and tests every 15 minutes, counted
together. A member can ask for 10 codes a day, and 10 a day at most go to an address
that is not the account's own.

`BP_ALERT_MAIL=off` keeps the addresses, so `on` starts it again, from the alerts
that are new by then. An administrator can also change it
[on the admin page](#settings-on-the-admin-page). Any other value stops the
server at start.

## Alerts sent through another app

Each member can have their [alerts](./using/alerts.md#use-another-app) sent to a
push service. Nothing is sent until a member turns it on.

| Variable                                               | Values                                | Default           | If you change it                                                                                    |
| ------------------------------------------------------ | ------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------- |
| `BP_ALERT_PUSH_ORIGINS`                                | origins separated by commas, or `off` | `https://ntfy.sh` | Members can use the servers you list, and no other. `off` hides the setting and stops every message |
| `BP_ALERT_NTFY`, `BP_ALERT_GOTIFY`, `BP_ALERT_APPRISE` | `on`, `off`                           | `on`              | `off` stops every message through that service, and members can no longer choose it                 |

To use your own ntfy, Gotify or Apprise API server, list it. An origin is the
scheme, the host and the port if there is one, with nothing after it:

```dotenv
BP_ALERT_PUSH_ORIGINS=https://ntfy.sh,http://gotify:8080
```

An administrator can also open or close each service
[on the admin page](#settings-on-the-admin-page). Closing one keeps the
members' addresses: once it is open again, the alerts that are new by then are
sent, without a new setup. The list of servers can be changed in `.env` only.

BudgetPilot proposes a topic when a listed host has `ntfy` in its name, such as
`ntfy.example.com`. For any other server, members type the address.

What the server sends:

- It goes to a listed origin only, and follows no redirect. An address on
  another host is refused, so a member cannot point the server at your network.
  Plain `http` and private hosts work only where you list them.
- By default the message says how many alerts are new and nothing else. A
  member can add the kind of each alert with the name of the account, category
  or bank. BudgetPilot adds no amount.
- The service sees the message, the topic or key, and your server's IP address.
  With `ntfy.sh`, that service is run by someone else; list your own instead to
  keep messages on your machines.
- One request an hour per member and per running server, and one when a server
  starts, only when there is a new alert. Members can send 5 tests every 15
  minutes.

The address is encrypted in the database with `TOTP_ENCRYPTION_KEY` and is not
in a member's export. Changing `RATE_LIMIT_HASH_SECRET` changes the topic
proposed next, not an address in use.

Each message writes one `budgetpilot.alerts.push` line to the
[log](./logging.md). A value that is not a list of origins stops the server at
start.

## Mail

BudgetPilot can send mail through a mail server you already have. It is
optional: without it, an administrator resets a forgotten password. It sends
[alerts by email](#alerts-by-email) to the members who ask for them, a link to
whoever [forgot their password](#passwords-and-sessions), word of a
[change to how a member signs in](#passwords-and-sessions), and a test when you want one.

1. Add the server to `.env`:

   ```dotenv
   BP_SMTP_HOST=smtp.example.com
   BP_SMTP_USER=budget@example.com
   BP_SMTP_PASSWORD=the-password-of-that-account
   ```

   Many providers refuse the usual password here and give one made for apps,
   often called an app password.

2. Restart the app.
3. Open **Administration** > **Settings** > **Email** and select **Send a test**.
   The message goes to the address of your own account.

| Variable                           | Values                               | Default        | If you change it                                                          |
| ---------------------------------- | ------------------------------------ | -------------- | ------------------------------------------------------------------------- |
| `BP_SMTP_HOST`                     | a name or an address, without a port | none           | Empty, the app sends no mail                                              |
| `BP_SMTP_PORT`                     | 1 to 65535                           | `587`          | Use 465 if your provider asks for it                                      |
| `BP_SMTP_SECURITY`                 | `auto`, `tls`, `starttls`, `off`     | `auto`         | Needed only when the port does not follow the usual rule, described below |
| `BP_SMTP_USER`, `BP_SMTP_PASSWORD` | the account on the mail server       | none           | Set both, or neither for a server that asks for no password               |
| `BP_SMTP_FROM`                     | one email address                    | `BP_SMTP_USER` | Needed when the user name is not an address, or to send from another one  |

The password can also come [from a file](#secrets-in-files). These settings are
in `.env` only: the admin page shows the server and the sender, and never the
password.

Every message comes in two versions: one with the logo, a button or a code, and
one in plain text for a mailbox that shows only that. Nothing in it is loaded
from the internet or from your server, so opening a message tells nobody, and it
looks the same when the app is reachable only at home.

### Encryption

Unless you turn it off, the connection is encrypted and the server's
certificate is checked. `auto` uses TLS from the start on port 465, and requires
STARTTLS on any other port. If the server offers no encryption, nothing is sent.

- **A server with a certificate from your own authority**: give Node.js that
  authority with `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`. With Docker, mount the
  file into the container. No setting makes mail accept any certificate.
- **A relay on the same machine, without encryption**: set
  `BP_SMTP_SECURITY=off`. The messages then travel in the clear, and the app
  refuses to start if a password is set.

### If the test fails

The page says what went wrong, with the number the mail server answered when it
gave one. Your provider's help explains that number.

| The page says                        | Look at                                                                                                     |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| The server cannot be reached         | The host and the port. Many home and cloud networks block port 25: use 587 or 465                           |
| No encrypted connection was possible | The port and `BP_SMTP_SECURITY`: 465 goes with `tls`, 587 with `starttls`                                   |
| The server's certificate was refused | `BP_SMTP_HOST` must be the name on the certificate, not an IP address                                       |
| Sign-in refused                      | The user name, and whether the provider wants an app password                                               |
| Sender address refused               | `BP_SMTP_FROM`: most providers accept only an address of the account                                        |
| The server stopped answering         | The mailbox first, since the message may still arrive, then the port                                        |
| The server refused the message       | The number. One that starts with 4 is temporary: try again later                                            |
| Accepted, but nothing arrives        | The spam folder, then the SPF and DKIM records of the sender's domain, which your provider's help describes |

The app accepts 5 tests every 15 minutes from one administrator or one network.
Each message writes one `budgetpilot.mail.send` line to the [log](./logging.md),
without the address or the text. A setting written wrong stops the server at
start and names the variable.

## Optional features

Both are off by default, and neither makes a single network call while off.

```dotenv
LLM_ENABLED=false         # the assistant's model, no screen yet: docs/reference/ai-model.md
BANK_SYNC_ENABLED=false   # automatic bank sync, see docs/bank-sync.md
```

The other `LLM_*` and `BP_LLM_*` settings, such as `BP_LLM_QUEUE_DEPTH` and
`BP_LLM_USER_HOURLY`, change nothing today either, but an invalid value
stops the app at startup. The [configuration reference](./configuration-reference.md#ai-connection) lists them.

## Receipts

Members can attach files to their transactions
([receipts](./using/receipts.md)). Three **optional** settings bound them.

```dotenv
BP_RECEIPT_MAX_MB=10              # 20 maximum
BP_RECEIPTS_MEMBER_QUOTA_MB=1024  # 3072 maximum
BP_RECEIPTS_DIR=/data/receipts
```

`BP_RECEIPT_MAX_MB` is the largest file a member can attach. 20 is a hard
ceiling, because a backup brings back no larger one. Lowering the limit never loses a receipt already stored: a restored backup
brings back files up to 20 MB.

`BP_RECEIPTS_MEMBER_QUOTA_MB` is the room all the receipts of one member may
take. Multiply it by your number of members to know how much disk to plan. 3072
is a hard ceiling: a member's backup is a zip that holds every receipt, and
that format stops being readable everywhere at 4 GB.

An export of transactions takes up to 1 GB of receipts, whatever the quota. A
backup takes them all.

A value outside the range stops the app at startup. A value other than the
default is named in the startup log. An administrator can also change the two
limits [on the admin page](#settings-on-the-admin-page).

`BP_RECEIPTS_DIR` is the folder that holds the files. In the image it is
`/data/receipts`, on the volume every Compose file mounts, so there is nothing
to set. The app creates it with the first receipt. If you change it, mount a
volume there that the user `65532` can write to: the rest of the container's
file system is read-only. If you run several copies of the app on one database,
they all need the same folder.

Three facts to know before you open the instance to other people:

- The files are not encrypted by the app. Protect the disk they are on, as you
  do for the database.
- They are not scanned for viruses. The app checks that the content is one of
  the five accepted formats, removes the metadata of photos, and serves every
  receipt as a download, to its owner only.
- They are not in the database, so
  [a backup of the instance](./operations.md#the-receipts) has two parts.

## Upload size

**If a statement was refused as too large, split it by date range and import
the parts.** That is safe: duplicate detection works per transaction rather
than per file, so the overlap between two pieces is imported once. It holds as
long as every piece is read through the same columns, which splitting a file by
date range does not change. See
[duplicate detection](./reference/imports.md#duplicate-detection).

The rest of this section is why that works, and what to change if it is a
backup rather than a statement that was refused.

To accept longer statements instead, raise `BP_IMPORT_MAX_ROWS`, here or in
**Administration** > **Settings**.

```dotenv
BODY_SIZE_LIMIT=41000000
BP_IMPORT_MAX_ROWS=1000             # optional, 5000 maximum
BP_BACKUP_MAX_MB=20                 # optional, 40 maximum
IMPORT_XLSX_MAX_UNCOMPRESSED_MB=8   # optional, 32 maximum
BACKUP_MAX_JSON_NODES=2000000       # optional, 4000000 maximum
CSV_MAX_COLUMNS=512                 # optional, 4096 maximum
COLUMN_MAPPINGS_PER_USER=50         # optional, 500 maximum
```

| What you are uploading    | What limits it                                                             | Can you change it                 |
| ------------------------- | -------------------------------------------------------------------------- | --------------------------------- |
| A bank statement, `.csv`  | 1,000 transactions and 256 KB, and a limit on how many columns it declares | all three, the first two together |
| A bank statement, `.xlsx` | the same as sent, and one more limit on the sheet once opened              | yes                               |
| A backup, to restore      | 20 MB, and a second limit on how many entries it holds                     | both                              |
| A receipt                 | 10 MB, and [a limit per member](#receipts)                                 | both                              |

The `.xlsx` row has one more limit because a spreadsheet file is a compressed
archive: a small file can hold a very large sheet, so the app also checks how
big the sheet is once opened. That one is
`IMPORT_XLSX_MAX_UNCOMPRESSED_MB` below.

`BP_IMPORT_MAX_ROWS` sets how many transactions a statement can hold, and its
size follows: 256 bytes for each, and never less than 256 KB. At 5,000, a
statement can weigh 1.28 MB.

**5,000 is a hard ceiling and a higher value stops the app at startup.**
Importing 5,000 transactions takes 12 to 21 seconds, depending on the database,
against about 2 for 1,000 on SQLite. The other pages keep answering meanwhile, but the
member waits, and many reverse proxies give up after 60 seconds. Each upload
also costs more, so if you open the instance to people you don't know, lower
[the number of uploads](#how-many-uploads-one-account-may-make) when you raise
this.

The backup row has two limits for a related reason: a 20 MB file can hold a
few thousand entries or several million, and it is the number of entries
rather than the size that decides how much memory opening it takes. That
second one is `BACKUP_MAX_JSON_NODES` below.

`BODY_SIZE_LIMIT` is not in the table because it is not about any one of
these: it caps every HTTP request, and it exists so the largest of the above
fits through, a backup of 40 MB with 1 MB for the rest of the form. **Lowering
it also lowers the largest backup a member can restore**, whatever
`BP_BACKUP_MAX_MB` says. Up to version 1.6 the Compose files wrote `21000000`.
The app reads that value as `41000000`, so there is nothing to change when you
update. Set below `BP_RECEIPT_MAX_MB`, it also refuses the largest
receipts, without saying why. Raising it does not raise any of the limits in the
table.

It applies only to signed-in requests. The app also refuses, before reading it,
any signed-in request larger than a backup may be, or than 20 MB if that is
more, with 1 MB of room for the form. Before sign-in, the app refuses any
request body over 16,384 bytes, whatever this is set to, so a visitor without
an account can't make the server read a large upload ([#1434](https://github.com/NonoHM/budgetpilot/issues/1434)).

`IMPORT_XLSX_MAX_UNCOMPRESSED_MB` is **optional**: leave it out entirely and
you get 8, which is the measured default. It is not one of
[the three secrets](#the-three-secrets), and unlike those, its absence never
stops the app. It is the last of the limits on an `.xlsx`: the one on
the sheet once opened, rather than on the file as sent.

8 MB is roughly two and a half times the largest workbook a spreadsheet
application produced that still fits under the 256 KB upload limit. If a
genuine export is ever refused, raise it, and please
[open an issue](https://github.com/NonoHM/budgetpilot/issues): the number
came from a measurement and a better measurement should replace it.

**32 is a hard ceiling and a higher value stops the app at startup** rather
than being quietly reduced to 32.

Where 32 comes from, since a ceiling nobody can justify is a number someone
will eventually raise. Opening a workbook holds the server's only thread for
as long as it takes, so the limit is set by how long you are willing for one
upload to make the app unresponsive. Measured on the shape that costs most,
tens of thousands of small XML elements rather than one large one:

| Unpacks to          | Memory to open it | Time to open it |
| ------------------- | ----------------- | --------------- |
| 3.2 MB (a real one) | ~100 MB           | 153 ms          |
| **8 MB** (default)  | 192 MB            | **340 ms**      |
| 16 MB               | 310 MB            |                 |
| **32 MB** (ceiling) | 467 MB            | **1054 ms**     |
| 48 MB               | 672 MB            |                 |
| 64 MB               | 845 MB            |                 |

32 is the largest of those whose parse still takes about a second. Every sheet
is now read twice, once to check how far it spreads and once to open it, so
count double: an operator who sets 32 accepts a freeze of about two seconds from
a single upload, three times the default's. That's why it is the most the app
accepts. The same number also limits how much text the cells of one sheet can
hold together.

Refused rather than clamped, and that is the more important half. A limit
that silently reduces your value honours itself and discards your intent:
your import goes on failing, for a reason your own configuration says should
not apply, with nothing anywhere connecting the two.

### This limit is per upload, not per server

Worth knowing before you raise it. Nothing queues imports, so two people
importing at once, or one person with two tabs, both happen. The limit on
[how many uploads one account may make](#how-many-uploads-one-account-may-make)
counts uploads over 15 minutes; it does not stop two from running at once.

Memory does not add up the way you would expect, because the imports do not
actually overlap: the server parses them one after another, so two 32 MB
imports peak at 587 MB rather than twice 467 MB. What adds up is the wait.
Two simultaneous 32 MB imports hold the server for **1007 ms at a stretch**,
during which it answers nothing at all, and four take 3.9 seconds. At the
default of 8 the same figures are 290 ms and 502 ms.

So the limit bounds what one upload costs, and the total is yours to manage.
If your instance has several active users, that is an argument for leaving
the default alone rather than raising it.

Any value different from 8 is also named in the startup log, alongside the
default. That line exists for the person reading logs after an incident, who
is usually not the person who changed the setting.
