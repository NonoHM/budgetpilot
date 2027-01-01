# Troubleshooting

Known gotchas, roughly in the order people hit them. Something else broken?
[Open an issue](https://github.com/NonoHM/budgetpilot/issues), this page is
a list of traps, not a bug tracker.

First reflex, always:

```bash
docker compose logs budgetpilot
```

---

## The container starts and immediately dies, over and over

Look at the last lines of the logs. If it says:

```
Error: RATE_LIMIT_HASH_SECRET is required (set it in your environment)
```

or the same for `TOTP_ENCRYPTION_KEY`, that variable is empty or missing in
`.env`. Generate a value, then run `docker compose up -d` (a plain `restart`
keeps the empty value). The crash is deliberate: the app refuses
to run with a security control switched off.

```bash
cat .env    # every one of the three secrets should have a long value
```

If instead the logs show a Prisma error code such as `P3009` or `P3018`, a
database migration failed and the app is refusing to serve against a
half-migrated database. Do not delete the volume: see
[If a migration fails partway](./operations.md#if-a-migration-fails-partway).

## Registration always says the token is invalid

You paste the `BOOTSTRAP_TOKEN` and the form rejects it every time.

It's a copy-paste problem. Copy the entire value after the `=`, including
any trailing `=` characters, with no leading or trailing space and no line
break in the middle:

```bash
grep BOOTSTRAP_TOKEN .env
```

An empty `BOOTSTRAP_TOKEN` is no longer a silent cause. Before your first
account exists, the app refuses to start without one
(`BOOTSTRAP_TOKEN is required to create the first account` in the logs).
After that, a blank value logs a warning saying registration now only works
through an invitation link. Either way it's in the logs, which it never used
to be.

Another possibility: you're using the value from a `.env` you regenerated
since. `npm run setup` rewrites all three secrets every time it runs, so an
older token is dead.

## Every form fails with "Cross-site POST form submissions are forbidden"

Pages load, but login, registration and every other submission return a 403.

`ORIGIN` in `.env` doesn't match the URL in your address bar. It has to be
exact: same protocol, same host, same port, no trailing slash.

| You open                     | `ORIGIN` must be             |
| ---------------------------- | ---------------------------- |
| `http://localhost:3001`      | `http://localhost:3001`      |
| `http://192.168.1.42:3000`   | `http://192.168.1.42:3000`   |
| `https://budget.example.com` | `https://budget.example.com` |

If you changed the port and your `.env` has **no** `ORIGIN` line, there is
nothing else to do: compose builds `ORIGIN` from `APP_PORT`, so the two cannot
drift apart. If your `.env` **does** set `ORIGIN`, that line wins over the
default and both values have to move together. Or delete the line and let the
default do it. Restart after editing.

## Login succeeds then bounces me straight back to the login page

You're reaching the app over plain HTTP at something that isn't localhost:
a LAN address like `http://192.168.1.42:3000`, or a bare hostname.

Anywhere but on `http://localhost` or `http://127.0.0.1`, the session cookie carries the `Secure` flag by
default, and browsers refuse to store a `Secure` cookie over plain HTTP. So the login itself works, the cookie is thrown away, and the
next page load looks logged-out.

Fix it by telling the app this is a LAN instance:

```dotenv
PUBLIC_INSTANCE=false
```

Restart, and the `sys_startup` line should read
`"budgetpilot.config.cookies_secure":false`. Your
session cookie then travels in clear text on your network, which is the
trade you're making. Do it on a network you trust, never on an
internet-reachable instance.

Prefer HTTPS? Put a certificate in front of it with the
[Caddy overlay](./reverse-proxy.md) and leave `PUBLIC_INSTANCE` alone. Or
tunnel, so the browser still talks to localhost:

```bash
ssh -L 3000:localhost:3000 you@your-server
```

On `http://localhost`, BudgetPilot up to 1.7 does the same in Safari before
version 27. Update BudgetPilot, or set `PUBLIC_INSTANCE=false` until you do if
you only open the app on the computer that runs it.

Full explanation in
[configuration](./configuration.md#public_instance-and-the-session-cookie).

## Port is already allocated

```
Error response from daemon: ... bind: address already in use
```

Something else on the machine owns that port. Find what:

```bash
# Linux/macOS
lsof -i :3000
```

Then either stop it, or move BudgetPilot: set `APP_PORT` to a free port in
`.env` and start again. `ORIGIN` follows on its own unless your `.env` sets it
explicitly, in which case move that too.

## `docker compose up` says the .env file is missing

```
env file /path/to/.env not found
```

You're either in the wrong folder, or you never created `.env`. It has to
live next to the compose file. See
[getting started, step 2](./getting-started.md#2-create-your-env).

On the published image, the `COMPOSE_FILE` line that names the compose file
lives in `.env`, so without it Compose says
`no configuration file provided: not found` instead. Restore `.env`, with
that line, in the folder you installed in. Don't run the command from
another folder: plain `docker compose` can pick up a compose file in a
parent directory when the line is missing, and start something else.
See [your Compose files](operations.md#your-compose-files).

## `npm install` fails while building bcrypt or better-sqlite3

Both compile native code, so they need a C++ toolchain:

- Debian/Ubuntu: `sudo apt install python3 build-essential pkg-config`
- macOS: `xcode-select --install`
- Windows: use WSL

This only affects the no-Docker setup. The Docker images already contain
what's needed.

## The Docker build takes forever

The first `--build` takes 5 to 10 minutes, most of it compiling those same
two native dependencies inside the container. That's expected. Later builds
reuse the cache and are much faster.

Don't want to build at all? Use the published image, see
[getting started option A](./getting-started.md#option-a-docker-published-image-easiest).

## The interface is in French

The interface follows the language your browser asks for: French when your
browser prefers French, English for any other language. English is the default.

To change it, go to **Settings** > **Preferences** > **Language and
currency** and choose it in **Interface language**. BudgetPilot keeps that choice for this browser, whatever language
the browser asks for.

## My CSV import is rejected

**You don't have to reshape your file.** If BudgetPilot can't read it, the
import summary offers **Designate the columns**, and you tell it which column
holds the date, the label, and the amount. It remembers your answer, so the
next statement from that bank imports without asking.

Extra columns are fine. BudgetPilot ignores what it doesn't recognise and
imports the rest, so a bank export with fifteen columns works when three of
them are the ones it needs.

### Why this works

```csv
Date,Libellé,Montant,Solde,Référence
01/06/2026,MERCERIE LAFAYETTE,-45.20,1204.80,REF000101
```

Three columns are recognised by name, `Solde` and `Référence` are ignored, and
the file imports. Accented spellings work too.

### Why this doesn't

```csv
Date,Libellé,Débit,Crédit
01/06/2026,MERCERIE LAFAYETTE,45.20,
```

The amount is split across two columns. Designating one of them would drop
every row carried by the other, so BudgetPilot refuses the file instead of
importing half your statement. Combine the two into one signed column, where
an expense is negative.

More refusals you can act on:

- **A date it can't read.** The message shows the value it read and the forms
  it accepts, for example `unrecognised date: “01/06/26” (expected: DD/MM/YYYY or
YYYY-MM-DD)`. Accepted forms are listed in the
  [import reference](./reference/imports.md#accepted-date-formats).
- **A line in another currency than the account.** A line is added only to an
  account in its own currency, never converted. The summary counts the lines
  left out, for example _1 line in GBP not added: import this file into an
  account in GBP._ Import the same file again into an account in that
  currency. The other lines still import.
- **A currency code ISO 4217 does not list.** The line is refused as an
  unsupported currency, and the other lines still import.
- **A date whose year is before 1000 or after 9999.** The message names the
  range, for example `year out of range: “16/01/0050” (expected: 1000 to
9999)`. No supported database stores such a year faithfully, and no column
  you could designate instead changes what the file itself wrote, so this row
  is refused on its own; the rest of the file still imports.
- **A date more than one year after today.** The message shows the date, for
  example `date too far ahead: “31/12/9999” (at most 1 year from today)`.
  Only this row is refused. Correct the date in the file and import it again.

If instead the message reads _This statement is in GBP. Choose an account in
GBP._, that's a different check: the file itself is fine, but it declares a
currency other than the account you chose. Pick an account already in that
currency, or select **Create an account in GBP**, which creates the account in
the statement's currency.

If your statement has no header row and the designation screen says **headers
detected**, open any column and switch **First line** from **headers** to **data**.
Without it, BudgetPilot reads your first transaction as a title and you lose
it. This happens when BudgetPilot can't read the file's dates, for example a
year written with two digits.

Still stuck? A new import profile is a welcome contribution, see
[CONTRIBUTING.md](../CONTRIBUTING.md).

## My import ran, but says it may not have saved

This is different from every message above, all of which happen before
anything is written. Very rarely, the database itself has a problem partway
through writing the rows of a file that already passed every check. Three
different sentences can show, and each says something different about how
much landed:

- **"The import did not complete, and no transaction was saved."** Nothing
  landed. Import the file again.
- **"Import of {date} stopped after N transactions."** Some rows landed
  before the write stopped. Delete that run in **Imports**, then import the
  file again.
- **"The import stopped: some transactions may have been saved."** BudgetPilot
  cannot tell what landed. Check **Imports** for a run with today's date
  before importing again, so you don't create a second, overlapping one.

None of these mean your file was wrong. Once you've acted on the sentence,
importing the same statement again is safe: duplicate detection catches
whatever already landed.

## A total says some items are not in it

The message reads, for example, _2 items in USD are not in these totals._ The
app converts each amount into your base currency at the rate of the amount's
date, and it has no rate for that date. It leaves the amount out rather than
guess a rate.

Select **Exchange rates** beside the message. Under **Rates in force today**,
the page shows each currency you use with its rate, or why it has none. Under
**Type a rate**, it fills in the date of the oldest item still waiting for a
rate. The reasons it gives:

- **No rate from the European Central Bank yet.** The server has not
  downloaded the rates, or cannot reach the ECB. Check the log for a
  `budgetpilot.rates.fetch` line and its `budgetpilot.rates.outcome`
  ([logs](./logging.md#budgetpilotratesfetch)). `network` means the server
  cannot reach `https://www.ecb.europa.eu`: allow that host, or type the rate.
- **The latest European Central Bank rate is over a week old.** The download
  stopped working, and a downloaded rate counts for 7 days past its date.
- **The European Central Bank publishes no rate for this currency.** Type the
  rate.
- **No rate.** The server runs with `BP_EXCHANGE_RATES=off`, so members type
  every rate.

A rate you type applies from its date until a newer European Central Bank
rate. See [exchange rates](./configuration.md#exchange-rates).

## I forgot my password

On the sign-in page, select **Forgot password?**, type your email and open the
link you receive. It works once, for one hour. You choose a new password, then
sign in with it.

If the page tells you to ask an administrator, your instance cannot send the link.
They can [reset your password](./using/admin.md#the-user-table): you get a
temporary one, and choose a new one when you sign in. It works once, within 24
hours by default.

If nothing arrives:

- Look in the spam folder.
- Check the address: the page gives the same answer when no account uses it.
- Wait until the next day after many requests: an account receives 30 links a day at most.
- Ask an administrator, who can [test the mail server](./configuration.md#if-the-test-fails).

### Reset it on the server

If you are the administrator and no mail can reach you, reset the password where
the app is running:

1. Run the command. With Docker, in the folder of your Compose file:

   ```bash
   docker compose exec budgetpilot /nodejs/bin/node scripts/reset-password.mjs
   ```

   Without Docker, in the app's folder:

   ```bash
   npm run db:reset-password
   ```

2. Press Enter to accept the email in brackets, or type yours. The command
   proposes an email when the instance has one administrator.
3. Copy the temporary password, and sign in with it. The app asks for a new
   one.

The command resets any account, and does what
[**Reset password**](./using/admin.md#the-user-table) does: it signs the
account out everywhere, revokes its access tokens and stops its alerts to
another app or address. If you lose the
temporary password, or it has expired, run it again.

- **Too many attempts.** Wrong passwords typed earlier still count. Wait 15
  minutes, then sign in.
- **The command says that the account is suspended.** Another administrator has
  to [reactivate it](./using/admin.md#suspending-a-member) first.
- **The app asks for a two-factor code.** A reset leaves two-factor
  authentication on. See [the next section](#i-lost-my-two-factor-device).

The reset appears in your **Recent security activity** and in the
[server's log](./logging.md#budgetpilotauthnpassword_reset_on_server). Anyone
who can run commands on your server can run this one, as they can already read
your database: protect that access first.

## I lost my two-factor device

Sign in with one of the recovery codes shown when you enabled it. Then, in
**Settings**, set two-factor up again on the new phone with your password and a
second recovery code: you get ten new codes
([the steps](./using/two-factor.md#if-your-codes-stop-being-accepted)). No
button in the admin panel does this for someone else, by design: a stolen
administrator session could use it on any account.

Out of recovery codes too? Whoever runs the instance turns two-factor off on the
server, where the app is running. If the request comes from someone else, make
sure that it is really them first, for example by phone: afterwards, their
password alone opens the account.

1. Run the command. With Docker, in the folder of your Compose file:

   ```bash
   docker compose exec budgetpilot /nodejs/bin/node scripts/reset-two-factor.mjs
   ```

   Without Docker, in the app's folder:

   ```bash
   npm run db:reset-two-factor
   ```

2. Type the email of the account, or press Enter to accept the one in brackets.
3. Sign in with the usual password, and set two-factor up again.

The command deletes the remaining recovery codes, signs the account out
everywhere, revokes its access tokens and stops the alerts sent to another app or
email address. The password and the data stay. It
appears in the member's **Recent security activity** and in the
[server's log](./logging.md#budgetpilotauthntwo_factor_reset_on_server).
