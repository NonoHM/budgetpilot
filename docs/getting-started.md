# Getting started

From nothing to a running BudgetPilot you can log into. Every command here is
meant to be copy-pasted as-is. If you've never used Docker or a terminal
before, you can still get through this: follow the boxes in order and don't
skip the checks.

Three ways to run it, pick one:

| Path                                                                | For you if                             | Time    |
| ------------------------------------------------------------------- | -------------------------------------- | ------- |
| [Docker, published image](#option-a-docker-published-image-easiest) | You just want to use the app           | ~2 min  |
| [Docker, built from source](#option-b-docker-built-from-source)     | You want to run your own modifications | ~10 min |
| [No Docker](#option-c-no-docker-node-directly)                      | You're going to work on the code       | ~10 min |

If you're not sure, take option A.

---

## Before you start

You need **Docker** for options A and B. Run this:

```bash
docker compose version
```

If it prints something like `Docker Compose version v2.30.0` (v2 or newer),
you're set. If it says "command not found", install
[Docker Desktop](https://docs.docker.com/get-started/get-docker/) (Windows,
macOS) or Docker Engine with the Compose plugin (Linux), then come back and
run the check again.

On Windows, run everything below from **Git Bash** or **WSL**, not from
PowerShell. The `openssl` and `cat > file <<EOF` commands won't work in
PowerShell.

---

## Option A: Docker, published image (easiest)

No clone, no build, no Node.js. You download one file, generate three
secrets, and start the app.

The published image is multi-arch (`linux/amd64` and `linux/arm64`): Docker
pulls the right one automatically, whether you're on a regular PC/server or
an arm64 machine (Raspberry Pi 4/5, Apple Silicon, AWS Graviton).

### 1. Make a folder and grab the compose file

```bash
mkdir budgetpilot && cd budgetpilot
curl -fO https://raw.githubusercontent.com/NonoHM/budgetpilot/main/docker-compose.prebuilt.yml
```

### 2. Create your `.env`

BudgetPilot needs three secrets: one to gate account creation, one to hash
the identifiers used by login rate limiting, one to encrypt two-factor
secrets at rest. This block generates all three and writes the file for you.
Paste it whole:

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

The block creates `.env` readable by your account only, because it holds the
three secrets. If `.env` already has content, it writes nothing and says why.

Check it worked:

```bash
cat .env
```

You should see seven lines. The first three carry a long random value after
the `=`, `BUDGETPILOT_VERSION` carries a version number like `0.13.1`, and
`COMPOSE_FILE` names your Compose file, so every later command is plain
`docker compose`. An overlay you add later goes on that line
([your Compose files](./operations.md#your-compose-files)).
Without `openssl`, the block writes nothing and says so. Install it, or see
[generating secrets without openssl](#generating-secrets-without-openssl)
below.

### Why the version line matters

`BUDGETPILOT_VERSION` is the version you will be running, and it is worth one
paragraph because getting it wrong is quiet rather than loud.

Leave it out and the compose file uses `latest`. That sounds like "always
current" and is not: `up -d` starts whatever image your machine downloaded last
time, which may be months old, and nothing tells you. Pin it and you can always
answer "which version am I on". The app shows the same number under
**Settings** > **Account and security** once you are in.

The block looks the version up rather than printing one on this page, because a
number written here would be wrong the day after the next release and nobody
would notice. **If the lookup cannot reach GitHub, no `.env` is written.** The
block stops and tells you where to find the number by hand. That is on purpose:
an empty value would silently go back to `latest`, which is the exact problem
the pin is here to prevent.

Choosing an older version on purpose is fine, and is what a pin is for. Running
one by accident is not, and that is what this avoids.

There is no `ORIGIN` line here, on purpose. The compose file works `ORIGIN` out
from `APP_PORT`, so a `.env` that says nothing about it always agrees with the
port you published. Write `ORIGIN` by hand and you opt out of that, and the two
drift apart the first time you change the port.

Values ending in `=`, or containing `+` and `/`, are normal. That's what
base64 looks like, not a broken copy-paste.

> **Port 3000 already used** by something else on your machine? Change
> `APP_PORT` to a free port, for example `APP_PORT=3001`, and open that port
> in your browser. There is nothing else to change: `ORIGIN` follows
> `APP_PORT` on its own as long as you have not written an `ORIGIN` line of
> your own. If you have, the two must name the same port, or every form in the
> app is refused. See
> [troubleshooting](./troubleshooting.md#every-form-fails-with-cross-site-post-form-submissions-are-forbidden).

### 3. Start it

```bash
docker compose pull
docker compose up -d
```

The `pull` is the step that fetches the version you pinned. `up -d` on its own
starts the image already in your local Docker cache and reports success either
way, so skipping the pull is how you end up running an older build than the one
in your `.env` with nothing on screen saying so.

First run downloads the image, which takes a minute or two. `-d` means it
keeps running in the background after the command returns.

### 4. Check it's alive

```bash
docker compose logs budgetpilot
```

Each line is a JSON object. You want two of them near the end: a
`sys_startup` line carrying `"budgetpilot.config.cookies_secure":true` and
`"budgetpilot.config.database_provider":"sqlite"`, and a line whose
`budgetpilot.console.text` reads `Listening on http://0.0.0.0:3000`. To see
only those two:

```bash
docker compose logs budgetpilot | grep -E 'sys_startup|Listening on'
```

`0.0.0.0:3000` is the port _inside_ the container, which never changes. The
one you open in the browser is your `APP_PORT`.

`"budgetpilot.config.cookies_secure":true` is the default and the right value here: browsers
accept a `Secure` cookie over `http://localhost`. If you plan to reach the
app from another device on your LAN instead, read
[reaching it from another device](#reaching-it-from-another-device) before
you try.

If instead you see the container restarting in a loop, jump to
[troubleshooting](./troubleshooting.md).

### 5. Create your account

Open **http://localhost:3000** (or your custom port). You'll land on the
login page.

**The interface picks its language from your browser**, so the exact wording
on screen depends on that and this guide names controls by what they do
rather than by their label. French and English are the two languages
shipped; a browser asking for anything else gets English. Below the sign-in
form, follow the link that offers to create an account. Once you're in you
can pin the language in **Settings** > **Preferences** > **Interface language**. The choice is remembered per browser rather than per account.

Registration is closed by default, so the form asks for a token, in the
field for the bootstrap token. It's the `BOOTSTRAP_TOKEN` in your `.env`:

```bash
grep BOOTSTRAP_TOKEN .env
```

Copy the value after the `=` (the whole thing, including a trailing `=` if
there is one) and paste it into the form. The first account created this way
becomes the admin automatically.

Registration attempts are limited to **5 per 15 minutes per address** (an
IPv6 address counts by its /56, see [configuration](configuration.md#how-attempts-are-counted-per-address)), so
that a short or hand-picked token can't be guessed by brute force. If you
mistype the token five times the form stops accepting attempts and tells you
to try again later, and you'll need to wait out the 15 minutes. Check the
value with the `grep` above rather than retrying.

You're done. Next: [put some data in it](#first-steps-in-the-app).

---

## Option B: Docker, built from source

Same result as option A, except the image is built from your local checkout,
so any change you make to the code ends up in it.

```bash
git clone https://github.com/NonoHM/budgetpilot.git
cd budgetpilot
npm run setup
docker compose up -d --build
```

`npm run setup` asks whether you run Docker and whether to enable bank sync,
then writes a complete `.env` with three freshly generated secrets. It only uses Node.js built-ins, so it works on a fresh clone
without running `npm install` first. It also detects if port 3000 is taken
and offers you a free one, keeping `APP_PORT` and `ORIGIN` in sync for you.

No Node.js on the machine? Skip `npm run setup` and write the `.env` by hand
with the block from [option A step 2](#2-create-your-env). It's the same
file, the script just saves you the typing. In a checkout the block writes no
`COMPOSE_FILE` line, because Compose finds `docker-compose.yml` by itself. If you write it in an editor
instead, run `chmod 600 .env` afterwards, because it holds the three secrets.

`--build` compiles the image. The first build takes 5 to 10 minutes because
two dependencies (bcrypt, better-sqlite3) are compiled from source inside
the container. That's normal, not a hang. You need `--build` again after
every code change.

Then follow [step 4](#4-check-its-alive) and
[step 5](#5-create-your-account) above. The commands are the same.

---

## Option C: No Docker, Node directly

This runs the Vite dev server, with hot reload. It's the contributor setup,
not a way to run the app long-term.

**Prerequisites:** Node.js 26.15.1 (the version in `.nvmrc`), and a working
C++ toolchain, because bcrypt and better-sqlite3 compile native code during
`npm install`:

- Debian/Ubuntu: `sudo apt install python3 build-essential pkg-config`
- macOS: `xcode-select --install`
- Windows: use WSL, don't fight this natively

If you use [nvm](https://github.com/nvm-sh/nvm), `nvm install && nvm use`
picks up the right Node version from `.nvmrc`. Otherwise install 26.15.1
however you normally do.

```bash
git clone https://github.com/NonoHM/budgetpilot.git
cd budgetpilot
npm install
npm run setup
```

`npm run setup` asks two questions. Answer `n` to the Docker one. After it
finishes, paste the rest:

```bash
npm run db:generate    # all three database clients, not just the one you configured
npx prisma migrate dev
npm run dev
```

Open **http://localhost:5173** and create your account with the
`BOOTSTRAP_TOKEN` from `.env`, same as
[step 5](#5-create-your-account) above.

`npm run setup` sets `ORIGIN=http://localhost:5173` for this server.
Invitation links use it, so change it if you open the app at another address.

Your database is a single file, `dev.db`, at the root of the checkout. To back
it up or to move to a newer version, see
[without Docker](./operations.md#without-docker) and
[updating](./operations.md#updating).

---

## Reaching it from another device

Everything above assumes you open the app on the machine running it, at
`http://localhost:3000`. Two extra lines are needed to reach it from your
phone or laptop instead, and skipping them is the single most common way to
get stuck.

Over plain HTTP on your LAN, at the machine's own address:

```dotenv
ORIGIN=http://192.168.1.42:3000
PUBLIC_INSTANCE=false
```

Both matter. `ORIGIN` has to be the exact URL you type, or every form
returns a 403. `PUBLIC_INSTANCE=false` drops the `Secure` flag from the
session cookie, which browsers otherwise refuse to store on a plain-HTTP
address that isn't `localhost`, leaving you logged out on every page load.
The app prints a warning at startup while this is on, because your session
cookie then travels in clear text on your network. That is a reasonable
trade on a home LAN and not one to make anywhere else.

Restart after editing, then check the `sys_startup` line in the logs says
what you expect: `"budgetpilot.config.public_instance":"lan"` and
`"budgetpilot.config.cookies_secure":false`, followed by a
`budgetpilot.config.insecure_cookies` warning.

Want a real domain and HTTPS instead? That's a Caddy overlay and three
commands: see [reverse proxy](./reverse-proxy.md). Leave
`PUBLIC_INSTANCE` alone in that case.

---

## First steps in the app

A fresh account is empty apart from 14 default categories, and it counts in
euros.

**If your money is not in euros, set your base currency first.** Go to
**Settings** > **Preferences** and choose it in **Base currency**. Every total
is in this currency. An account can hold another currency, and totals convert
its amounts at the rate of each one's date
([currencies and exchange rates](./using/currencies.md)).

Then fill the account, in one of two ways.

**Import a statement** (**Imports** > **New import**). CSV, XLSX, OFX, QFX,
QIF and CAMT.053 (`.xml`) files are accepted.

**You don't pick a profile.** For a CSV file, BudgetPilot reads the header row
and works out the format itself. These are the ones it knows:

| Format           | What it is                                |
| ---------------- | ----------------------------------------- |
| Banque Populaire | Their statement export                    |
| Revolut          | Their statement export, French or English |
| In-house format  | BudgetPilot's own CSV export              |
| Generic          | Any other CSV, matched by column name     |

If it recognises none of them, it asks you which column is which. See
[importing a statement](./using/imports.md) for that screen.

The **In-house format** recognises five shapes: the seven-column header the
oldest exports wrote, the ten-, eleven- and twelve-column ones that followed,
and the thirteen-column one exports write today. A file you exported months ago still
imports, unchanged: an older shape is kept, never replaced.

The eleventh column is `compte`. It names the account each transaction came
from, so the file says where your transactions live and not only what they were.
It is filled in when everything in the export is from one account, and left
empty when the export mixes several, because naming the wrong account would be
worse than naming none.

The twelfth column is `devise`, the currency of each line, such as `EUR` or
`JPY`. Each amount is written in its own currency, so `1200` on a `JPY` line is
1,200 yen. When you import the file, only the lines in the account's currency
are added; the import lists the others.

The thirteenth column is `nature_ligne`. It holds the nature you set on the
transaction itself, and stays empty when the nature comes from its category.
The `nature` column shows the nature the app uses either way. On re-import, a
nature you set comes back set, and one from a category follows your categories
again. A transaction you marked **Transfer** therefore stays out of income and
expenses after the round trip, and one that is a transfer only through its
category still counts.

The other extra columns exist so a **split transaction** survives the trip, one
payment recorded against several categories. See
[splitting a transaction](./using/split-transactions.md) for how to make one,
and the [split reference](./reference/split-transactions.md) for the exact
column meanings. The export writes one line per category the money went to,
and `montant_total`, `part` (`1/2`, `2/2`, …) and `categorie_parent` are what
put those lines back together as one transaction with its parts, rather than
as several separate transactions. Two limits worth knowing:

- Re-importing the export of one account adds nothing, whichever account the
  transactions came in through. The `compte` column names the account each line left, and
  a re-import lands back on that same account rather than a fresh one, so
  every line is recognised as one you already have and reported as a
  duplicate rather than imported twice.

  This can still add a second copy in two narrow cases: if the account it
  named has since been deleted, or if two of your accounts happen to share
  the exact same name. Either way, BudgetPilot refuses to guess rather than
  risk filing a statement into the wrong account, and the export lands in
  your CSV account instead, beside the originals.

  You will be warned before it happens: the import screen spots that the file
  repeats an earlier import and asks you to confirm. If you confirm, you get both
  copies, and you can delete the new import from **Imports**.

  A transaction you added by hand is recognised too, by its date, label,
  amount and direction. If you change one of these after the export, a
  re-import adds the old version back.

  An export that covers several accounts names none of them. One transaction
  added by hand beside your bank's is enough. The lines then land in your CSV
  account, and those that came from a bank account are added a second time,
  often without a warning ([#1808](https://github.com/NonoHM/budgetpilot/issues/1808)).
  If it happens, delete the new import from **Imports**.

  To move a statement between instances, or to keep a copy you can restore,
  use **Settings** > **Data** > **Backup and restore** rather than the CSV
  export. A backup restores your
  transactions exactly as they were, whichever format they arrived in.

- A part's **note** is not exported. Everything else about a split comes
  back exactly as it went out: its parts' categories, their amounts, their
  order, and the category the transaction returns to if you remove the
  split.

Your bank isn't listed? You usually don't have to do anything. BudgetPilot
matches columns by name, so most exports import as they are. This is the
shape it understands without help:

```csv
date,label,amount,category
2026-01-15,CARREFOUR MARKET,-42.30,Alimentation
2026-01-28,SALAIRE,2450.00,
```

- `date`, `label` and `amount` are required, `category` is optional and can
  be left empty.
- `category` is matched against the category name, and a name that matches
  nothing creates a new category. A category has one name, the one you see, so
  write in your file exactly what the Categories page shows. The 14 built-in
  categories are created under French names, which is what the sample above
  uses; if you accepted the offer to rename them into your own language, use
  the new names instead.
- **Extra columns are ignored, not refused.** A bank export with a balance
  and a reference column imports fine; BudgetPilot uses what it recognises.
- Column names are matched loosely: `Libellé`, `libelle`, and `Description`
  all fill the label. Accents and capitals don't matter.
- Dates can be `2026-01-15`, `15/01/2026`, `15.01.2026`, or `15-01-2026`.
  If nothing in the file says whether the day or the month comes first,
  BudgetPilot asks.
- If nothing matches, BudgetPilot asks you to designate the columns rather
  than refusing the file.
- Amounts are signed: negative is an expense, positive is income. A zero
  amount is rejected.

Duplicates are detected per transaction, so re-importing an overlapping
statement creates only the rows that are new. The comparison uses the date,
the label, the amount and the direction: if you later re-read the same
statement through a different label or date column, those rows count as new,
and BudgetPilot asks before writing them. See
[duplicate detection](./reference/imports.md#duplicate-detection).

**Or enter transactions by hand**, if you just want to try it out. On an empty
dashboard, select **or add manually**. After the dashboard has data, the button
is **Add**. Choose **Expense** or **Income**, and type the amount
without a sign.

**Tag a few of them.** A category answers "what kind of spending is this",
and every transaction has exactly one. A tag answers "what was this for",
and a transaction can carry any number. That is what lets "Portugal 2026"
hold a train, a hotel and a restaurant while each keeps its own category.

Open a transaction from the Transactions list, type a name in the tags
field, press Enter, then Save. Typing a name that doesn't exist yet creates
it, so there is no list to set up first. Once a tag exists you
can filter the list by it, and the filter bar can then tag everything
currently matching in one action. A tag left on no transactions disappears
on its own, with no confirmation and nothing to clean up.

Once there's data in there: set a monthly budget per category (Budgets),
declare your accounts (Net worth), and let the categorization rules (Rules)
classify future imports for you.

---

## Generating secrets without openssl

If `openssl` isn't available, any of these produce an equivalent value.

With Node.js:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"  # BOOTSTRAP_TOKEN
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"     # the other two
```

With Python 3:

```bash
python3 -c "import secrets,base64;print(base64.b64encode(secrets.token_bytes(32)).decode())"  # BOOTSTRAP_TOKEN
python3 -c "import secrets;print(secrets.token_hex(32))"                                      # the other two
```

`RATE_LIMIT_HASH_SECRET` and `TOTP_ENCRYPTION_KEY` must be 64 hex characters
exactly. `BOOTSTRAP_TOKEN` has no format constraint, it just needs to be long
and random. Generate it with one of the commands above rather than picking
one by hand. Registration is rate limited (5 attempts per 15 minutes per IP),
but that bounds guessing rather than preventing it, and it is no substitute
for a token with real entropy. Use three different values, never the same one
twice.

Write them into `.env` with the other lines the block writes:
`BUDGETPILOT_VERSION`, `APP_PORT`, `COMPOSE_PATH_SEPARATOR=:` and, for the
published image, `COMPOSE_FILE=docker-compose.prebuilt.yml`. Then run
`chmod 600 .env`.

---

## Where to go next

- [Configuration](./configuration.md): every setting, and how to reach the
  app from your phone or another machine.
- [Reverse proxy](./reverse-proxy.md): a real domain with automatic HTTPS,
  via the optional Caddy overlay.
- [PostgreSQL or MySQL](./database-providers.md): only if you already run a
  database server. The install above uses SQLite and needs nothing.
- [Operations](./operations.md): updating, backups, moving to another
  machine.
- [Bank sync](./bank-sync.md): the optional automatic PSD2 connection.
- [Troubleshooting](./troubleshooting.md): when something's broken.
