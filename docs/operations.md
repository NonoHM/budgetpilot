# Running it day to day

Updating, backing up, moving machines, shutting down. Everything here
assumes Docker, except the parts marked **Without Docker**.

Every Compose command on this page is plain `docker compose`, run in the
folder that holds your Compose files and `.env`. The next section is what makes that safe.

## Your Compose files

An install is one base file plus the overlays you added: PostgreSQL or MySQL,
the reverse proxy, the AI model, the bank-sync key. Compose has to read all of
them on every command. If it reads only the base file, an upgrade recreates the
app without your overlays: a PostgreSQL install comes back as an empty instance
on SQLite, and the database container keeps running unused.

So the list lives in one place, a line in `.env`:

```dotenv
COMPOSE_PATH_SEPARATOR=:
COMPOSE_FILE=docker-compose.prebuilt.yml:docker-compose.postgres.yml:docker-compose.proxy.yml
```

- **The base file comes first**: `docker-compose.prebuilt.yml` for the
  published image, `docker-compose.yml` on a source checkout.
- **Adding an overlay means adding it to this line**, then running
  `docker compose up -d`. A file listed later wins where two set the same
  thing.
- **A `docker-compose.override.yml` goes last**, if you have one. Compose
  loads it by itself only while there is no `COMPOSE_FILE` line, so the day
  you write the line, it has to be in it.
- **`COMPOSE_PATH_SEPARATOR=:`** makes the `:` work on Windows too, where
  Compose otherwise expects `;`.

The `.env` block in the README writes this line for the published image. A
source checkout with no overlay needs none: Compose finds `docker-compose.yml`
and the override file by itself.

An install that predates the line can print it from its containers, which
each record the files Compose read when it created them:

```bash
p=$(docker inspect budgetpilot --format '{{index .Config.Labels "com.docker.compose.project"}}')
docker ps -a --filter "label=com.docker.compose.project=$p" --format '{{.Label "com.docker.compose.project.config_files"}}' | awk -F, '{print NF "\t" $0}' | sort -rn | cut -f2- | tr ',' '\n' | sed 's#.*[/\\]##' | awk 'NF && !seen[$0]++' | paste -sd: - | sed 's#^#COMPOSE_FILE=#'
```

It prints every file any of them was created from. If an update already ran
with fewer files than you use, the line is short: add the missing ones
yourself. Put the line in `.env`, with `COMPOSE_PATH_SEPARATOR=:` above it.

### Check the list

Before any command that recreates or deletes, such as an upgrade or an
uninstall, run these three in the folder that holds `.env`:

```bash
grep COMPOSE_FILE .env
env | grep COMPOSE_FILE || echo "exported: none"
docker compose config --services
```

- **The first** must print one line, naming every Compose file you use,
  including the ones you wrote yourself, such as a log or override file. A
  source checkout with no overlay prints nothing, which is correct.
- **The second** must print `exported: none`. Earlier versions of this page
  said to export the variable, and an exported value beats `.env`: run
  `unset COMPOSE_FILE`, and delete that line from your shell's startup file
  (`~/.bashrc`, `~/.zshrc`, `~/.profile` or `~/.bash_profile`).
- **The third** must print `budgetpilot`, plus one service per overlay that
  adds one: `postgres` or `mysql` for the database, `caddy` for the proxy,
  `ollama` and `ollama-volume-owner` for the AI model. If it prints a service
  you do not recognise, stop: with no line and no Compose file in the folder,
  Compose uses one from a parent folder, which belongs to another application.

No command in this documentation puts `-f` before the subcommand, where it
would replace the whole list. The `-f` in `docker compose logs -f` is another
flag: it follows the log.

## Everyday commands

```bash
docker compose ps                    # is it running?
docker compose logs -f budgetpilot   # follow the logs, Ctrl+C to stop watching
docker compose up -d                 # apply an edited .env (restart alone keeps the old values)
docker compose restart               # restart with the same settings
docker compose stop                  # stop, keep everything
docker compose down                  # stop and remove the container, keep your data
```

`docker compose down` is safe. **`docker compose down -v` is not**: the `-v`
deletes the named volumes, which means your database and any downloaded
Ollama models. Nothing undoes it.

A stop takes less than a second when nobody is using the app. A request that is
still running, such as a large import, gets 6 seconds to finish. After that it's
cut, because Docker kills a container after 10 seconds. To give requests more
time, set both limits in a `docker-compose.override.yml` file that is in
[your list](#your-compose-files), with the second one at least 4 seconds longer:

```yaml
services:
  budgetpilot:
    environment:
      SHUTDOWN_TIMEOUT: 30
    stop_grace_period: 34s
```

Up to version 1.7, a request got up to 30 seconds if `stop_grace_period` allowed
it. If you set that option yourself, add `SHUTDOWN_TIMEOUT` too.

## Routine maintenance

| When                | What to do                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Every week          | [Back up](#backups) the database and the receipts, and keep a copy on another machine                             |
| Once                | Keep a copy of `.env` in a safe place, apart from the backups: it holds [the encryption key](#the-encryption-key) |
| At each new release | Read « Before you upgrade », back up, then [update](#updating)                                                    |
| From time to time   | Restore a backup on a test instance: only that proves it works                                                    |
| If bank sync is on  | [Renew the certificate](./bank-sync.md#renew-the-certificate-before-it-expires) before it expires                 |

To hear about new releases, open the
[repository](https://github.com/NonoHM/budgetpilot) and choose **Watch** >
**Custom** > **Releases**.

## Updating

**Read the « Before you upgrade » section of every version you cross**, further
down this page, before running anything here. Some ask for a change before the
new image starts.

**[Check the list](#check-the-list) of Compose files.** Updating with a
partial list starts the app without your overlays.

**Take a backup first**: a copy of the whole database, as
[Backups](#backups) describes. [Rolling back](#rolling-back-a-bad-release)
restores it: migrations are not reversible, so if a release goes wrong the way
back is the backup, not the old image. The JSON export in Settings is no substitute, since it holds one
account. It takes a few minutes and it is the difference between a bad release
costing you an afternoon and costing you your data.

With Docker and SQLite, the app also makes
[a copy of its own](#the-copy-made-before-an-update) before an update changes the
database. It covers a forgotten backup and does not replace one: it is on the
same disk as the database, and it is deleted some days after the update.

**Make `.env` private, once.** An install set up before `.env` was created with
mode 600 can still have one that every account on the machine can read, and it
holds the three secrets. Run this in the directory that holds it: next to your
compose file under Docker, in the checkout without Docker.

```bash
chmod 600 .env
```

Without Docker, the app logs `budgetpilot.config.env_file_exposed` at startup
until you do. Under Docker it cannot check: the container never sees the file.

**Published image:**

If `.env` pins an exact version, such as `BUDGETPILOT_VERSION=1.2.3`, which is
what the `.env` block in the README and getting started writes, change it to
the new number from the
[releases page](https://github.com/NonoHM/budgetpilot/releases/latest) first.
Otherwise the pull fetches the same version again. Then:

```bash
docker compose pull
docker compose up -d
```

`docker compose pull` follows whichever tag you pinned. On `latest` that
includes the next major version, which is allowed to break compatibility. To
stay on a major and still receive fixes, pin the floating major tag in your
`.env`:

```dotenv
BUDGETPILOT_VERSION=1
```

That tag moves with every 1.x release and never onto 2.0. Pinning an exact
version instead (`1.2.3`) is also fine, and means you never receive a fix
until you change it.

**Built from source.** Get the new version and rebuild the image:

```bash
git pull
docker compose up -d --build
```

With Docker, database migrations run when the container starts, so there is no
separate step.

**Without Docker.** Follow these steps:

1. Stop the app with Ctrl+C, and [back up `dev.db` and `receipts`](#without-docker).
2. Get the new version, and the Node.js version it asks for:

   ```bash
   git pull
   cat .nvmrc
   ```

   If `node -v` prints an older version, install the new one. With nvm, run
   `nvm install`.

3. Install the packages, update the database and start the app:

   ```bash
   npm ci
   npm run db:generate
   npx prisma migrate deploy
   npm run dev
   ```

Use `npm ci` here, not `npm install`: after a change of Node.js version,
`npm install` keeps the SQLite module built for the old one, and every page
answers with an error.

### Checking the image is really ours

From 0.11.1 on, every published image is signed. The signature is made during
the release workflow with a short-lived Sigstore certificate, so there is no
signing key held anywhere that could be stolen. What the signature proves is
that this exact image was built and published by BudgetPilot's own release
workflow, and not substituted by someone with access to the registry.

**0.11.0 is an exception and is not signed.** Signing was added in that release
and its very first run failed, so the image published fine and the signing step
did not. 0.11.0 also has no SBOM attached for the same reason. Both are fixed in
0.11.1, and there is nothing wrong with the 0.11.0 image itself: it passed the
same build, vulnerability and boot checks as every other release. It simply
cannot be verified with the command below, so upgrade to 0.11.1 if you want to
check it.

Checking is optional and takes one command. Install
[cosign](https://docs.sigstore.dev/cosign/system_config/installation/), then:

```bash
cosign verify \
  --certificate-identity-regexp '^https://github\.com/NonoHM/budgetpilot/\.github/workflows/docker-publish\.yml@refs/tags/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  ghcr.io/nonohm/budgetpilot:latest
```

A good result prints a JSON block and exits 0. Anything else is a failure, and
the two failures worth telling apart are:

- `no signatures found` means the image carries no signature at all. Expected
  for 0.11.0 and earlier, for the reasons above.
- `no matching CertificateIdentity found` means the image is signed, but not by
  this project's release workflow. **Do not run it.**

Both halves of that command matter. Without `--certificate-identity-regexp` and
`--certificate-oidc-issuer`, cosign accepts a signature from anybody, which
proves only that the image was signed and nothing about who signed it.

The published tag is a multi-arch index, and each architecture inside it is
signed separately, so the command works the same on amd64 and arm64. To check
the exact image you are running rather than whatever the tag points at now,
substitute the digest:

```bash
cosign verify \
  --certificate-identity-regexp '^https://github\.com/NonoHM/budgetpilot/\.github/workflows/docker-publish\.yml@refs/tags/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  ghcr.io/nonohm/budgetpilot@sha256:<digest>
```

Each release also carries an SBOM (`budgetpilot-<version>.spdx.json`, the list
of everything inside the image) and a detached signature for it
(`budgetpilot-<version>.sigstore.json`). To check the SBOM came from us, download
both from the release page and run:

```bash
cosign verify-blob \
  --bundle budgetpilot-<version>.sigstore.json \
  --certificate-identity-regexp '^https://github\.com/NonoHM/budgetpilot/\.github/workflows/docker-publish\.yml@refs/tags/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  budgetpilot-<version>.spdx.json
```

### Check the MCP server

Each release also carries the program that
[connects an AI assistant](./using/ai-assistant.md): `budgetpilot-mcp.mjs` for any
assistant, `budgetpilot-mcp.mcpb` for the Claude desktop app, and a signature for
each. A member runs it on their own computer, never on the server. To check that it
came from us, download the file and its `.sigstore.json`, then run:

```bash
cosign verify-blob \
  --bundle budgetpilot-mcp.mjs.sigstore.json \
  --certificate-identity-regexp '^https://github\.com/NonoHM/budgetpilot/\.github/workflows/docker-publish\.yml@refs/tags/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  budgetpilot-mcp.mjs
```

If the signature is missing or does not match, do not run the file.

It writes no file and contacts only the address in `BUDGETPILOT_URL`. To have Node.js
enforce the files part, with Node.js 25 or later, start it with:

```bash
node --permission --allow-net --allow-fs-read=/full/path/to/budgetpilot-mcp.mjs \
  /full/path/to/budgetpilot-mcp.mjs
```

### Rolling back a bad release

Going back takes two things: the previous version, and the database as it was
before the upgrade, which is the backup you took. Migrations are not reversed by running an older version, so
the old version alone runs on a database it does not know. It can even
start without a warning, so an app that starts is not proof. Everything entered
since that backup is lost.

Do the steps in this order. Restoring first and changing the version afterwards
starts the new version again, which migrates the restored database.

1. Stop the app:

   ```bash
   docker compose stop budgetpilot
   ```

2. Choose the previous version.

   **Published image:** change the version in `.env`:

   ```dotenv
   BUDGETPILOT_VERSION=1.6.0
   ```

   **Built from source:** check out its tag and build it:

   ```bash
   git checkout budgetpilot-v1.6.0
   docker compose build
   ```

3. Restore the backup. With Docker and SQLite, if you have none, restore
   [the copy made before the update](#the-copy-made-before-an-update). Otherwise,
   use the commands for
   [SQLite](#the-whole-database-file-sqlite) or for
   [PostgreSQL or MySQL](#the-whole-database-on-postgresql-or-mysql). Their last
   line, `docker compose up -d`, starts the version you chose at step 2.
   `docker compose start` would start the version you are leaving.

4. Check that the app is running, and which version it is:

   ```bash
   docker compose ps
   ```

   The **IMAGE** column shows the version of a published image. In the app, it
   is under **Settings** > **Account and security**.

You stay on that version until you change it: edit `BUDGETPILOT_VERSION` again,
or run `git checkout main` in a source checkout, then follow
[Updating](#updating).

**Without Docker**, stop the app with Ctrl+C, then:

1. Check out the previous version, and install the Node.js version that its
   `.nvmrc` names:

   ```bash
   git checkout budgetpilot-v1.6.0
   cat .nvmrc
   ```

2. Install its packages:

   ```bash
   npm ci
   npm run db:generate
   ```

3. [Restore `dev.db`](#without-docker), then start the app with `npm run dev`.

**If you ran a version older than 1.4 on a 1.4 database**, run this once after
you upgrade again:

```bash
docker compose run --rm budgetpilot scripts/reset-category-authors.mjs
```

From 1.4, each transaction records who set its category: the member, a rule,
or the member accepting a suggestion. Older versions change categories without
updating that record, and one of those changes cannot be detected afterwards.
The command marks every record as unknown. It changes no category and no
figure. Add `--dry-run` first to print how many records it would reset. Outside
Docker, the same command is `npm run db:reset-category-authors`. If you
restored the backup you took before upgrading, you do not need it.

**What a rollback does not undo**, so nobody expects more from it than it
gives:

- The bad version stays on the releases page, keeps its git tag, and stays
  pullable by version and by digest. Nothing is deleted.
- Its signature stays valid, and that is correct rather than a gap. A signature
  proves the image came from this project's release workflow. It says nothing
  about whether the release was any good, and a rollback does not make the
  provenance false.
- Anyone who already pulled it still has it.
- Data written by the newer version stays written.

#### If you maintain this project

The steps above fix one install. To stop everyone else pulling the bad image,
repoint `latest` at the previous release's index digest:

```bash
docker buildx imagetools create \
  -t ghcr.io/nonohm/budgetpilot:latest \
  ghcr.io/nonohm/budgetpilot@sha256:<previous release index digest>
```

Get that digest from the release you are rolling back to:

```bash
docker buildx imagetools inspect ghcr.io/nonohm/budgetpilot:0.11.0 \
  --format '{{.Manifest.Digest}}'
```

This moves a tag and copies nothing, so the digest is unchanged and the
signature made for it still verifies. Confirm that before announcing the
rollback, using the verification command above against `latest`. The version
tag of the bad release is deliberately left alone: deleting or moving it would
break anyone who pinned it, which includes everyone who just followed the
rollback instructions above.

### If a migration fails partway

The container refuses to start rather than serving against a half-migrated
database, so the symptom is a container that exits immediately after an
upgrade. `docker compose logs budgetpilot` shows a Prisma error code.

Two facts decide what to do, and both were measured on SQLite, PostgreSQL and
MySQL rather than assumed:

- **The statements that ran before the failure are already committed.**
  `prisma migrate deploy` does not wrap a migration file in a transaction on
  any of the three engines, PostgreSQL included. If a migration contains
  several statements and the third fails, the first two are in your database.
  BudgetPilot's own migrations are written to survive this, but a failure
  still leaves a state that has to be looked at rather than guessed at.
- **One migration is a different number of statements on each engine, so the
  same failure leaves a different half-built state.** Prisma generates the SQL
  per engine, and what one writes inline another writes as a separate
  statement. The migration that adds the `ColumnMapping` table is **two**
  statements on MySQL, **three** on SQLite and **four** on PostgreSQL, because
  MySQL declares both indexes inside `CREATE TABLE` while PostgreSQL adds the
  foreign key afterwards. The one that adds a currency and an exponent to every
  amount is much larger: **27** statements on MySQL, **37** on PostgreSQL and
  **63** on SQLite, which rebuilds seven tables because it cannot change a
  column in place. So a mid-file failure on PostgreSQL can leave a table with
  its indexes and no foreign key, where the same failure on MySQL leaves either
  no table or a complete one. Read the migration file for **your** engine, under
  `prisma/migrations/<engine>/`, before deciding at step 3 below what actually
  landed.
- **Nothing further will run until you clear the failure.** Every later start
  fails with `P3009` and names the migration. This is a feature: the app
  cannot skip past a broken migration and quietly serve the wrong schema.

The recovery, in order:

1. **Take a backup now**, before touching anything. See "Backups" below. With
   Docker and SQLite,
   [the copy made before the update](#the-copy-made-before-an-update) holds the
   database as it was. Restarting does not replace it.
2. **Read the error.** `P3018` on the first failure names the migration and
   the database's own error underneath it, which is what tells you whether
   the cause is your data (a constraint violated by rows you already have) or
   the environment (disk full, permissions, a connection dropped).
3. **Decide which is true of that migration**, by inspecting the database:
   - it did not take effect, or took effect only partly: mark it rolled back,
     then let it run again;
   - it actually completed and only the recording failed: mark it applied,
     which records it without running it.
4. **Tell Prisma**, using the CLI that ships in the image. The runtime image
   has no shell, so this is `node` argv rather than a shell command:

   ```bash
   docker compose run --rm budgetpilot \
     node_modules/prisma/build/index.js migrate resolve \
     --rolled-back <migration_name>
   ```

   Use `--applied <migration_name>` instead for the second case.

5. **Start normally.** `docker compose up -d` runs the migrations again.

**Re-running restarts the migration file from the top.** After
`--rolled-back`, the whole file runs again, including any statement that had
already succeeded before the failure. That is the reason to inspect at step 3
rather than reaching for `--rolled-back` reflexively.

#### When re-running will not work

Some migrations cannot be run twice. Adding a column is the common case: the
second attempt says the column already exists and stops, so you end up back
where you started with one more error in the log.

The migration that adds a currency and an exponent to every amount is one of
these. If it fails partway, `--rolled-back` followed by a restart fails again.
Measured on PostgreSQL, the second attempt stops with error `42701`, "column
already exists". The other two engines stop for the same reason with their own
wording.

**What to do instead.** [Roll back](#rolling-back-a-bad-release) to the previous
version with the backup you took before the upgrade, so you are on a database
you understand, then work out why the upgrade failed before trying it again. The usual causes are the boring ones:
the disk filled up, the database connection dropped, or the container was
stopped mid-upgrade.

You can tell the two situations apart before you touch anything. Open the
migration file for your engine and look at the statements. If they are all
`ALTER TABLE ... ADD COLUMN`, `CREATE TABLE` or `CREATE INDEX`, re-running will
not work. If they are updates to existing rows, it will.

If you cannot tell what state the database is in,
[roll back](#rolling-back-a-bad-release) the same way and ask on the issue
tracker before trying again. A restore you understand beats a migration you don't.

### Before you upgrade to 1.8.0 (Caddy overlay only)

**If you use `docker-compose.proxy.yml`, take the new file and recreate the
stack once.** Its network now carries IPv6. Before, every IPv6 visitor arrived
under one address, and one stranger's wrong passwords could stop all of them
from signing in.

After you replace the file, run:

```bash
docker compose down
docker compose up -d
```

Don't add `-v` to the first command: it deletes your data. Without
`docker compose down`, some versions of Docker Compose leave Caddy stopped with
`network ... not found`. These two commands also fix that.

If the second command answers `Cannot read IPv6 setup for bridge`, IPv6 is off in
the host's kernel: set `BP_PROXY_IPV6=false` in `.env` and run it again.
[Visitors who share one address](reverse-proxy.md#visitors-who-share-one-address)
says what you lose.

To go back, put the former file back and run the same two commands.

### Before you upgrade to 1.7.0

**With Docker, nothing to change in `.env`, nor in the Compose files unless you use
the local AI overlay.** 1.7.0 adds fifteen migrations, sixteen on SQLite and on MySQL. No transaction, budget or
balance is rewritten. Take the database backup as usual: it is what
[going back to 1.6](#going-back-to-16) needs.

**Check these before you upgrade:**

| If you                                             | Do this                                                                                                                                                                                |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use Docker with SQLite                             | Keep twice the size of the database free on its volume. The app now [copies the database](#the-copy-made-before-an-update) before the update, and without room it does not start       |
| Use PostgreSQL or MySQL                            | Make a dump yourself. The app makes no copy of these databases                                                                                                                         |
| Use the local AI overlay (`docker-compose.ai.yml`) | Download the new file. It moves Ollama from 0.32.5 to 0.40.26, which fixes a critical flaw ([CVE-2026-103663](https://nvd.nist.gov/vuln/detail/CVE-2026-103663)). Your models are kept |
| Run several app containers on one database         | Stop every older one before you start 1.7.0. The search misses what an older one adds later, until the next start                                                                      |
| Run a script that exports often                    | Stay under 30 exports per member in 15 minutes, every format and the backup together, or raise [`BP_EXPORTS_PER_15_MINUTES`](./configuration.md#how-many-exports-one-member-can-make)  |
| Read the API with a strict client                  | Accept new fields: transactions gain `transferPairId`, categories gain `nature`. None is removed                                                                                       |
| Match the log against a fixed list of events       | Add the new ones, listed in [the log reference](./logging.md). No event is renamed                                                                                                     |
| Manage every setting in `.env`                     | Add `BP_ADMIN_SETTINGS=off`. The admin page can now change more settings                                                                                                               |
| Want no AI assistant connected                     | Add `BP_API_ASSISTANT=off`. None can connect until a member creates a token                                                                                                            |

**On a long history, the first start takes longer, once.** The app prepares the
search of every transaction before it answers. With 1,000,000 transactions it took
from 15 seconds to 2 minutes longer in our tests. The database then takes 15 to 20%
more room. If this step is cut, the next start goes on from there.

**If the app does not start and the log has `budgetpilot.boot.update_copy_failed`**,
nothing was changed in the database. Free some space and start again. If you
can't, make a backup yourself, add `BP_UPDATE_COPY=off` to `.env`, then run
`docker compose up -d`.

**Some figures and habits change:**

- **Forecast**: an imported expense now counts as money spent. The forecast on
  the dashboard and in Reports can change, and the earlier figure was wrong.
- **Reports**: a month under way is compared with the same days of the month
  before, not with the whole month.
- **Upcoming bills**: marking a bill as paid settles that payment only. Another
  payment of the same bill can show as unpaid again, which changes what is left
  to pay.
- **Savings goals**: a goal linked to an account that became a debt no longer
  counts that debt as savings. Its amount is corrected the next time it is read.
- **Alert addresses**: changing a password or two-factor authentication now stops
  the alerts sent to ntfy, Gotify, Apprise or another mailbox. Set them up again
  afterwards.
- **Receipts**: most JPEG or PNG photos over 500 kB are made lighter when they are
  attached, and the original is not kept. To keep them as taken, a member turns
  off **Make receipt photos lighter** in **Settings** > **Preferences**, in each
  browser.
- **Imports**: a statement that names no currency now opens its new account in
  the member's currency, not always in euros.
- **Notes**: a member can now write a note on any transaction. The text sent by
  the bank has moved to **Bank details**, in the same panel.

**A JSON export made by 1.7.0 does not restore on an earlier version**, whatever
it holds. An earlier version answers _Invalid or corrupted backup file._ An export
made by 1.6 restores on 1.7.0.

#### Going back to 1.6

Follow [Rolling back a bad release](#rolling-back-a-bad-release), and restore the
database as it was before the update. With Docker and SQLite, that can be
[the copy made before the update](#the-copy-made-before-an-update), kept for 7
days. Everything entered since the update is lost.

- **Remove `BP_API=read_only` from `.env` first**, if you added it. 1.6 does not
  know this value and refuses to start. Use `BP_API=off` to keep the API closed.
- **Do not run 1.6 on the updated database.** It can start, but attaching a
  receipt fails, a two-factor requirement is no longer applied, and if
  `read_only` was chosen on the admin page, the API accepts changes again.

### Before you upgrade to 1.6.0

**With Docker, nothing to change in `.env`.** 1.6.0 adds fifteen migrations.
They add tables and columns, and no transaction, budget or balance is
rewritten. Take the database backup as usual: it is what
[going back to 1.5](#rolling-back-a-bad-release) needs.

**Check these before you upgrade:**

| If you                                   | Do this                                                                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run the app without Docker               | Install Node.js 26.14 or later. Earlier versions are refused                                                                                            |
| Want no access from scripts              | Add `BP_API=off`. The [API](./configuration.md#the-api) is on, and answers nobody until a member creates a token                                        |
| Want no message sent outside your server | Add `BP_ALERT_BROWSER=off` and `BP_ALERT_PUSH_ORIGINS=off`. Nothing is sent until a member turns [notifications](./using/alerts.md) on                  |
| Manage every setting in `.env`           | Add `BP_ADMIN_SETTINGS=off`. Otherwise an administrator can also [change some of them on the admin page](./configuration.md#settings-on-the-admin-page) |

To turn off everything in the last three rows, paste this in the folder that
holds `.env`:

```bash
cat >> .env <<'EOF'

BP_API=off
BP_ALERT_BROWSER=off
BP_ALERT_PUSH_ORIGINS=off
BP_ADMIN_SETTINGS=off
EOF
```

**After you upgrade, back up one more folder.** The files members attach to
transactions are not in the database. Add [the receipts](#the-receipts) to your
backup.

**New passwords follow stricter rules.** Common ones, and those built on the
email address, are refused. A password already in use keeps working.

**A restore refuses a very large file.** The most it accepts for one member is
20,000 imports, 5,000 categories, tags, rules or receipts, and 1,000 accounts.
Nothing is erased when a file is refused. See
[the limits](./reference/backup-restore.md).

**A JSON export made by 1.6.0 does not restore on an earlier version.** An
earlier version refuses a file with fields it does not know, with _Invalid or
corrupted backup file._ If you might roll back, keep the database backup: it is
the one that restores onto the previous image.

### Before you upgrade to 1.5.0

**Nothing to change in `.env`.** 1.5.0 adds four migrations, and each one only
adds: a base currency on every member, set to EUR; a column for budgets that
carry their unspent balance; a table for recurring payments; and two tables
for exchange rates. No existing row is rewritten, so every figure reads as it
did before the upgrade. Take the database backup as usual.

**The server may make one outbound request at its first start.** If any
account, member, transaction, net worth line, budget or savings goal already
uses a currency other than EUR, the app downloads the European Central Bank
reference rates from `https://www.ecb.europa.eu`, then again every six hours.
An install where everything is in EUR makes no request. To keep the server
from contacting the ECB at all, for example on a server with no internet
access, add this line to `.env` before you upgrade:

```dotenv
BP_EXCHANGE_RATES=off
```

Members then type each rate themselves. See
[exchange rates](./configuration.md#exchange-rates) for what the request sends
and what members see when a rate is missing.

**A JSON export made by 1.5.0 does not restore on an earlier version.** The
file carries the recurring payments and exchange rates a member declared, and
an earlier version refuses a file with fields it does not know, with
_Invalid or corrupted backup file._ If you might roll back, keep the database
backup: it is the one that restores onto the previous image.

**A restore refuses a file with more than 20 000 typed exchange rates or 200
recurring payments for one member.** The app lets a member keep 10 000 rates
and 100 recurring payments, so a file the app exported stays under both
limits. A file edited by hand past them is refused with the same message.

### Before you upgrade to 1.3.0

**1.3.0 stops at startup on six settings it used to adjust or ignore without
saying so.** Most installs set none of them and have nothing to do. Check
yours before upgrading:

```bash
grep -E '^(PASSWORD_HASH_COST|SESSION_TTL_DAYS|INVITATION_TTL_HOURS|BANK_SYNC_FIRST_LOOKBACK_DAYS|LLM_TIMEOUT_MS|LLM_CONNECT_TIMEOUT_MS)=' .env
```

No output, or only lines ending in `=`, means there is nothing to change. An
empty value still means the default. Otherwise, compare each value with this
table:

| Setting                         | Accepted from 1.3.0 | What happened before                                                                                                                   |
| ------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `PASSWORD_HASH_COST`            | 12 to 15            | Below 12 became 12 and above 15 became 15; `13.0` and `0xd` were read as 13; anything unreadable became 12                             |
| `SESSION_TTL_DAYS`              | 1 to 400            | Any positive number was used, fractions included (`0.5` was 12 hours); `0`, a negative number or anything unreadable became 30         |
| `INVITATION_TTL_HOURS`          | 1 to 720            | Any positive number was used, fractions included, with no ceiling; `0`, a negative number or anything unreadable became 72             |
| `BANK_SYNC_FIRST_LOOKBACK_DAYS` | 1 to 3650           | A value outside the range or unreadable became 90; `30days` was read as 30                                                             |
| `LLM_TIMEOUT_MS`                | 1 to 600000         | Any positive whole number was used, with no ceiling; `0x10` was read as 16 and `1e3` as 1000; `0`, `1.5` or anything else became 45000 |
| `LLM_CONNECT_TIMEOUT_MS`        | 1 to 60000          | Same as above, with no ceiling; `0`, `1.5` or anything else became 2000                                                                |

Every value is written with the digits 0 to 9 only. Each range is wide enough
that a value chosen on purpose fits; the reasons for each limit are in
[Configuration](configuration.md#passwords-and-sessions).

**If the new version refuses to start**, the container stops after applying
its migrations, and its last log line is a `FATAL` JSON line whose
`budgetpilot.error.operator_message` begins with `BudgetPilot cannot start:`.
That message names every setting it refused, with the accepted range and the
default. Read it with `docker compose logs --tail 1 budgetpilot`. Edit that line in `.env`, or delete it to use the default,
then run `docker compose up -d` again. To go back to the previous version
while you decide, follow [Rolling back a bad release](#rolling-back-a-bad-release).

**1.3.0 ends a sign-in after 7 days without use**, inside the 30-day lifetime.
There is nothing to do: a sign-in open at the upgrade counts its 7 days from
the upgrade, so the upgrade signs nobody out. A sign-in that 1.3.0 ended for
inactivity stays ended if you go back to an earlier version. An earlier version
has no inactivity timeout and does not record use: under it, a sign-in made or
used under 1.3.0 ends 7 days after its last use there, however active its user
is; and after upgrading to 1.3.0
again, a sign-in made or used only under it may end at once, and its user signs
in again. To change the figure, set
`BP_SESSION_IDLE_TIMEOUT_HOURS`, described in
[Configuration](configuration.md#passwords-and-sessions).

**If you run the AI overlay (`docker-compose.ai.yml`)**, the extra Compose file
that adds Ollama: in 1.3.0 Ollama runs as an unprivileged user, with memory and
process limits, and no container but the app can reach it.

Before you start:

- **Write your list of Compose files into `.env`**, as
  [your Compose files](#your-compose-files) describes, with
  `docker-compose.ai.yml` in it, so that every command below uses all of
  them.

- **If an override file mounts your own directory at `/root/.ollama`**, change
  its target to `/var/lib/ollama/.ollama` and give the directory to Ollama's new
  user, uid 65532. Only the overlay's own volume is handed over for you:

  ```bash
  sudo chown -R 65532:65532 /path/to/your/ollama
  ```

  An Ollama installed on the host that shares that directory can then no longer
  write to it. The same applies, on every `up`, to a host directory you set as
  the `ollama_data` volume itself (`driver_opts` with `o: bind`).

- **With an NVIDIA GPU** (`docker-compose.ai.gpu.yml`): the new limits were not
  tested on a GPU
  ([#1024](https://github.com/NonoHM/budgetpilot/issues/1024)). If Ollama does
  not start after the upgrade, take the GPU file out of `COMPOSE_FILE`, run
  `docker compose up -d`, and say so on that issue.

Then decide whether you still need Ollama. No feature of 1.3 calls the model;
see [the local model connection](reference/ai-model.md).

**To stop using it**, keeping your data:

1. With `docker-compose.ai.yml` still in `COMPOSE_FILE`, stop the stack. This
   stops the app too, for a moment:

   ```bash
   docker compose down
   ```

2. Remove `:docker-compose.ai.yml`, and `:docker-compose.ai.gpu.yml` or
   `:docker-compose.ai.offline.yml` if present, from the `COMPOSE_FILE` line.
3. Upgrade as above. `docker compose ps` then lists no `ollama`.

The downloaded models stay in the volume whose name ends in `_ollama_data`, so
adding the overlay back finds them. To free the space instead, remove that
volume with `docker volume rm` and the image with
`docker image rm ollama/ollama:0.32.5`. The `LLM_*` lines in `.env` can stay: 1.3 still checks them at start, and
calls no model.

**To keep it:**

1. Get the new files. On a source checkout, `git pull` brings them. On the
   prebuilt image, keep a copy of the old ones, then download the new ones
   (`docker compose pull` fetches images, never these files; `-f` makes `curl`
   stop on an error instead of saving it as the file):

   ```bash
   cp docker-compose.ai.yml docker-compose.ai.yml.before-1.3
   cp docker-compose.prebuilt.yml docker-compose.prebuilt.yml.before-1.3
   curl -fO https://raw.githubusercontent.com/NonoHM/budgetpilot/main/docker-compose.ai.yml
   curl -fO https://raw.githubusercontent.com/NonoHM/budgetpilot/main/docker-compose.prebuilt.yml
   ```

   `docker-compose.ai.gpu.yml` has not changed and can stay.

2. If you use a model larger than the default, raise the memory limit first,
   or Ollama is stopped while it loads the model. Add a line to `.env`, for
   example `BP_OLLAMA_MEM_LIMIT=10g`. The default, `6g`, fits the default
   model, which peaked at 3.3 GB.

3. Upgrade as above: `docker compose pull`, then `docker compose up -d` (on a
   source checkout, `docker compose up -d --build`). The first `up` hands the
   existing model volume to Ollama's new user.

4. Check it worked:

   ```bash
   docker compose logs ollama-volume-owner   # prints nothing when every file was handed over
   docker compose exec ollama ollama list    # your models are still listed
   ```

If the first command prints
`ollama-volume-owner: some files in the Ollama volume could not be given to uid 65532`,
hand the volume over by hand. The rest of the stack is running; only Ollama
may fail:

```bash
docker compose stop ollama
docker volume ls    # the volume whose name ends in _ollama_data
docker run --rm -v <that volume>:/v --entrypoint chown ollama/ollama:0.40.26 -R 65532:65532 /v
docker compose up -d
```

If `ollama list` is empty, your models are somewhere Ollama no longer looks:
see the override-file point under « Before you start ».

To go back, rename the `.before-1.3` copies to their original names, then
follow [Rolling back a bad release](#rolling-back-a-bad-release).

1.3.0 also adds `BP_STRICT_SECRET_FILES`, off by default, which makes the
startup check on `.env` and the bank-signing key refuse rather than warn:
[Refusing to start on an exposed secret file](configuration.md#refusing-to-start-on-an-exposed-secret-file).

### Before you upgrade past 0.9.1 (reverse-proxy setups only)

**If you set `ADDRESS_HEADER` (and `XFF_DEPTH`) on the app, the new version
will refuse to start until you remove them.** This is deliberate. Those two
told the framework to trust `X-Forwarded-For` from anyone who could reach the
app, which let a client that reached the port directly forge its own address
and walk through every per-IP rate limit (login, MFA, registration, bank-sync
consent). The app now validates the header itself and trusts it only from a
proxy you name, so it will not run in the old, unverifiable configuration
rather than pretend to limit while not limiting.

What to change if you run behind a reverse proxy:

- **Remove** `ADDRESS_HEADER` and `XFF_DEPTH` from the app's environment.
- **Add** `TRUSTED_PROXIES`, set to your proxy's IP address or CIDR. The app
  trusts `X-Forwarded-For` only when the request's socket peer is inside this
  list; from anywhere else the header is ignored and the socket peer is used.
- **How to find the value:** if the proxy and app share a Docker network, run
  `docker network inspect <network>` and use the proxy container's address (or
  the network's subnet). If the proxy is a separate host, use that host's LAN
  address. If you use the bundled Caddy overlay
  (`docker-compose.proxy.yml`), this is already done for you: the overlay pins
  the network's ranges and sets `TRUSTED_PROXIES` to them, so just drop
  any `ADDRESS_HEADER`/`XFF_DEPTH` you added by hand.

If you do **not** use a reverse proxy, there is nothing to do: leave
`TRUSTED_PROXIES` unset and the app rate limits on the direct socket address,
which is correct. The startup log states which mode is active on every boot.

### Before you upgrade to the distroless image

**SQLite installs need a one-time `chown` on the data volume. PostgreSQL and
MySQL/MariaDB installs need nothing**: they don't use `/data`.

The runtime image now runs as user ID 65532 instead of the one earlier
images used. Your existing volume is still owned by the old ID, and the new
container cannot write to it. It tells you so and refuses to start rather
than failing later with a database error that names neither the cause nor
the fix: the log's last line is a `budgetpilot.boot.data_dir_not_writable`
event naming `/data` and uid 65532, whose sentence carries the fix below.

Fix it once, with the container stopped:

```bash
docker compose down
docker volume ls                    # find your volume, usually <project>_budgetpilot_data
docker run --rm -v budgetpilot_budgetpilot_data:/data busybox chown -R 65532:65532 /data
docker compose up -d
```

The `busybox` helper is not an oddity to work around: the app image has no
`chown`, and no shell to run one in. That is the point of the new base: the
image contains node and the app, and essentially nothing else. Use any image
you like for this, `busybox` is just small.

If you use a bind mount instead of a named volume (`- ./data:/data` in your
compose file), the equivalent is:

```bash
sudo chown -R 65532:65532 /path/to/your/data
```

Nothing else changes: same commands, same environment variables, same
volume, same data. Two things that were possible before are not any more,
both covered under [Looking inside the container](#looking-inside-the-container).

### Before you upgrade past 0.2.2

**Category names that differ only in case or accents become one category.**
"Courses" and "courses", "Café" and "Cafe" used to be two separate
categories. From this version they are the same one, everywhere: budgets,
category natures, reports, and the import rules that already worked this
way.

This is a consistency fix, not a new feature. Rules and label search have
always matched names this way, so a budget on "Courses" already looked
broken to anyone who had also pinned transactions to "courses": the spending
simply never counted. Now it does.

What happens on your data, once, the first time the new version starts:

- Categories, import buckets, budgets, and category natures whose names fold
  together are merged into the oldest of them. Transactions follow.
- For a budget or a nature, the value kept is the one you edited most
  recently.
- Import buckets pointing at different bank connections or different
  provider accounts are **not** merged, because that would drop a real link.
  You get a warning in the logs naming how many.
- Net worth accounts are **not** merged either, because merging balances and
  snapshot histories has no automatic answer. Existing pairs keep working.
  Only creating or renaming one onto another is refused from now on.

Once the merge has run, the database itself enforces the rule, not just the
app: two categories, two budgets, or two category natures whose names fold
together can no longer exist at all. Import buckets and net worth accounts
are the two exceptions, and stay checked by the app alone, because both have
a state a database constraint cannot express: the pair of buckets left
unmerged just above, and a deleted net worth account that keeps its history.

Read exactly what will change on your own data before upgrading:

```bash
docker compose run --rm budgetpilot scripts/normalize-names.mjs --dry-run
```

That prints every merge it would make, by name, and writes nothing. Take a
backup first either way, see [Backups](#backups).

The container's entrypoint is `node`, so what you append is what node runs.
Outside Docker, in a checkout with `npm install`, the same preview is
`npm run db:normalize-names -- --dry-run`, and that form stays in
`package.json`. It is only the _in-container_ form that changed: the image no
longer ships npm, and soon ships no shell at all.

**One more one-time step runs at the same start**, and this one changes
nothing you can see. The app computes a fingerprint for each imported
transaction, used to recognise a row you already have when you re-import a
statement. It now compares those fingerprints itself instead of leaving the
comparison to the database, which is what lets BudgetPilot run on PostgreSQL
and MySQL. You get two log lines, `budgetpilot.backfill.started` and
`budgetpilot.backfill.completed`, both with `budgetpilot.backfill.name`
`dedupe_key_hashes`, and nothing else: no transaction is merged, moved, or
dropped.

**Version 1.7 adds one more such step**, for the search in **Transactions**.
The app stores each label a second time, without accents or capitals, so that
the database can look for a word itself. The log lines carry the name
`search_text`. With
1,000,000 transactions, the first start took from 15 seconds to 2 minutes longer
in our tests, the longest on PostgreSQL with many accented labels. If this step
is cut, the next start goes on from there.

- **Room.** The database grows by 15 to 20%. On PostgreSQL the transactions
  table can take twice its size for a while, and the room is then used again.
- **Several app containers on one database.** Stop every older one before you
  start the new version. Transactions an older one adds later are missing from
  the search until the next start.
- **Going back.** This step adds nothing to the usual way back: older versions
  ignore the new column.

**Account emails have to be ASCII from this version.** The rule applies when
an account is created or invited, never when one signs in: an account already
registered with a non-ASCII address keeps working and keeps signing in
normally. MySQL and MariaDB compare emails without regard to accents, so
"café@example.com" and "cafe@example.com" would be one account there and two
on SQLite and PostgreSQL. Requiring ASCII keeps one answer on every engine.

One case needs an action from you: **a pending invitation whose address
contains non-ASCII characters can no longer be used.** The invitee cannot
register with it, and no amount of retrying changes that. Open
**Admin > Invitations**, revoke it, and issue a new one to an ASCII address
(or to no address at all, which makes the link usable by whoever holds it).
Invitations you issued to ASCII addresses are unaffected. Someone who hits
this is told what is wrong on the registration page, so they can tell you
which invitation to reissue.

**PostgreSQL and MySQL/MariaDB are supported from this version.** Nothing
changes for you if you do nothing: SQLite stays the default and stays the
recommended setup. See [using PostgreSQL or MySQL](./database-providers.md)
if you want to move to a server engine. Two optional Compose overlays run
one for you. Moving an existing install means exporting your data and
importing it into an empty instance; there is no in-place conversion.

### Before you upgrade past 0.2.0

Two changes need a look at your `.env` first, and one is worth knowing
about.

**`BOOTSTRAP_TOKEN` is now required to bootstrap.** If
`REGISTRATION_MODE=admin_only` (the default), the token is blank, **and no
admin account exists yet**, the app refuses to start rather than accepting
the blank value and silently rejecting every registration attempt, which is
the bug being fixed. Generate one (`openssl rand -base64 32`), or set
`REGISTRATION_MODE=open` if that's genuinely what you want.

An instance that already has its admin account is unaffected: a blank token
there just means nobody can register except through an invitation link from
the admin panel, which is a normal way to run a finished instance. You get a
warning in the logs, not a crash.

**`PUBLIC_INSTANCE=false` now really does drop the `Secure` flag** from the
session cookie, and HSTS with it. It used to be a no-op under Docker, where
`NODE_ENV=production` forced both on regardless. If you have that line in
your `.env` while serving the app over HTTPS, remove it: it was expressing
the opposite of what you want and is no longer ignored. If you set it
because you're on a plain-HTTP LAN, it now works as documented and login
stops bouncing you back to the login page.

**Since 1.3, nothing calls the model** (decision record
[#1009](https://github.com/NonoHM/budgetpilot/issues/1009)). To stop running
Ollama, follow « To stop using it » under
[Before you upgrade to 1.3.0](#before-you-upgrade-to-130): taking the AI
overlay out of `COMPOSE_FILE` alone does not stop the Ollama already running.

To pin a version instead of tracking `latest`, set it in `.env`:

```dotenv
BUDGETPILOT_VERSION=0.2.0
```

Release notes are in [CHANGELOG.md](../CHANGELOG.md).

## Serving it over HTTPS

Reaching the app from outside the machine it runs on means a certificate.
There's an optional Caddy overlay for that, which handles Let's Encrypt on
its own: see [reverse proxy](./reverse-proxy.md). A LAN-only instance over
plain HTTP doesn't need it, see
[configuration](./configuration.md#public_instance-and-the-session-cookie).

## Backups

Two options, and they answer different questions: a full copy of the
database, which is what you restore from, and the in-app JSON export, which
is what you move one account's data with.

If you run PostgreSQL or MySQL instead of the default SQLite, the first one
is a dump rather than a file copy. Skip to [PostgreSQL or
MySQL](#the-whole-database-on-postgresql-or-mysql). Everything else on this
page is the same on every engine.

### The whole database file (SQLite)

This is the real backup: every user, every setting, every transaction.

```bash
docker compose stop
docker compose cp budgetpilot:/data/budgetpilot.db ~/budgetpilot-$(date +%F-%H%M).db
docker compose start
chmod 600 ~/budgetpilot-*.db
```

Stopping first matters. Copying a SQLite file while the app is writing to it
can hand you a truncated database that looks fine until you need it.

The last line keeps other accounts on the machine from reading the copy. It holds
every member's data. The date and time in the name keep one backup from overwriting the previous
one. A copy of 0 bytes is not a backup, so check the size:

```bash
ls -lh ~/budgetpilot-*.db
```

**If you set `DATABASE_URL` to a `file:` path, the database is that file.** Use
its path in place of `/data/budgetpilot.db`, here and in the restore below. The
value the running container holds is the one that counts, which can differ from
`.env` until the next `docker compose up -d`. Read it with:

```bash
docker compose exec budgetpilot /nodejs/bin/node -e 'console.log(process.env.DATABASE_URL)'
```

**If the copy reports that `/data/budgetpilot.db` does not exist**, your install
predates the file's rename and its database is `/data/dev.db`: use that name
instead. Nothing needs migrating. When the app opens `/data/dev.db` on
its own, its startup log says so.

To restore, put the name of your backup in the first line, then paste the rest:

```bash
BACKUP=~/budgetpilot-2026-12-28-0915.db
```

```bash
docker compose stop budgetpilot
docker compose up --no-start
docker run --rm -i --user 65532:65532 --volumes-from budgetpilot busybox:1.37 sh -c 'db=/data/budgetpilot.db; cat > "$db.restore" && test -s "$db.restore" && rm -f "$db-journal" "$db-wal" "$db-shm" && { [ ! -e "$db" ] || mv -f "$db" "$db.before-restore"; } && mv -f "$db.restore" "$db"' < "$BACKUP" &&
  docker compose up -d
```

The `docker run` line writes the file as the user the app runs as. `docker compose cp`
leaves it owned by `root`, and the app then stops at startup with
`attempt to write a readonly database`. The database in place is replaced only
after the whole backup is copied. If the restore stops halfway, the app stays
stopped: run the block again. The database you replaced stays on the volume as
`budgetpilot.db.before-restore`, until the next restore replaces it.

### The copy made before an update

With Docker and SQLite, the container copies the database before an update
changes it. The copy is on the same volume, beside the database:
`/data/budgetpilot.db.before-update`. It is as old as the update, so restore it
only to go back to the previous version.

| Question                  | Answer                                                                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| When is it made?          | At the first start of a version that changes the database. A start with nothing to change, and a first install, make none                                                                            |
| How many are kept?        | One. The next update replaces it                                                                                                                                                                     |
| What if the update fails? | The copy stays as it is, however many times the container restarts                                                                                                                                   |
| How long is it kept?      | 7 days once the update is done, or `BP_UPDATE_COPY_DAYS`. The app checks once a day and at each start. If the update never finishes, the copy stays                                                  |
| What deletes it sooner?   | Deleting any account, so that a deleted account is not left in it                                                                                                                                    |
| How much space is needed? | Twice the size of the database, free on the volume. The copy being replaced counts as free. With less, the app does not start and changes nothing: the log has `budgetpilot.boot.update_copy_failed` |
| What does it not hold?    | [The receipts](#the-receipts) and [the encryption key](#the-encryption-key)                                                                                                                          |
| Who can read it?          | The account the app runs as                                                                                                                                                                          |

To turn it off or change the 7 days, see
[configuration](./configuration.md#the-copy-made-before-an-update).

To go back to the previous version with this copy:

1. Follow steps 1 and 2 of [Rolling back a bad release](#rolling-back-a-bad-release),
   which stop the app and choose the previous version. Everything entered since
   the update is lost.
2. Put the copy in place of the database:

   ```bash
   docker compose up --no-start
   docker run --rm --user 65532:65532 --volumes-from budgetpilot busybox:1.37 sh -c 'db=/data/budgetpilot.db; test -s "$db.before-update" && rm -f "$db-journal" "$db-wal" "$db-shm" && { [ ! -e "$db" ] || mv -f "$db" "$db.before-restore"; } && mv -f "$db.before-update" "$db"' &&
     docker compose up -d
   ```

If the second command prints nothing and the app does not start, there is no
copy: restore a backup instead. The database you replaced stays on the volume as
`budgetpilot.db.before-restore`, until the next restore replaces it. If your
database is `/data/dev.db` or a path you chose, use that path in the command.

On PostgreSQL and MySQL, and without Docker, the app makes no copy. On
PostgreSQL and MySQL, the log has a `budgetpilot.boot.update_not_copied` line
before an update changes the database: only a dump made before that brings the
previous version back.

### Without Docker

The database is `dev.db` at the root of the checkout, and the files members
attach to transactions are in `receipts`, beside it. Stop the app, then copy
both:

```bash
NOW=$(date +%F-%H%M)
(umask 077; cp dev.db ~/budgetpilot-$NOW.db; [ ! -d receipts ] || tar -cf ~/budgetpilot-receipts-$NOW.tar receipts)
```

To restore, stop the app and put the names of your backups in these two lines:

```bash
BACKUP=~/budgetpilot-2026-12-28-0915.db
RECEIPTS=~/budgetpilot-receipts-2026-12-28-0915.tar
```

Then paste the rest:

```bash
cp "$BACKUP" dev.db.restore && test -s dev.db.restore &&
  rm -f dev.db-journal dev.db-wal dev.db-shm && mv -f dev.db.restore dev.db
tar -xf "$RECEIPTS"
```

If you have no receipts, leave out the last line.

### The whole database on PostgreSQL or MySQL

There is no file to copy: use the engine's own dump tool, which is the only
thing that can produce a consistent snapshot while the app keeps running.
The commands below assume the bundled overlays from [using PostgreSQL or
MySQL](./database-providers.md), where the server runs as a service next to
the app. Pointing at a server you run yourself is the same command with your
own host and credentials.

BudgetPilot ships no backup wrapper on purpose. A wrapper that silently
produces a corrupt dump is worse than a one-liner you can read.

**PostgreSQL:**

```bash
(umask 077; docker compose exec -T postgres pg_dump -U budgetpilot -Fc budgetpilot > ~/budgetpilot-$(date +%F-%H%M).dump)
```

To restore, put the name of your backup in the first line, then paste the rest:

```bash
BACKUP=~/budgetpilot-2026-12-28-0915.dump
```

```bash
docker compose stop budgetpilot
docker compose exec -T postgres pg_restore -f /dev/null < "$BACKUP" &&
  docker compose exec -T postgres psql -U budgetpilot -d budgetpilot -c 'DROP SCHEMA public CASCADE' -c 'CREATE SCHEMA public' &&
  docker compose exec -T postgres pg_restore -U budgetpilot -d budgetpilot --clean --if-exists --single-transaction < "$BACKUP" &&
  docker compose up -d
```

**MySQL/MariaDB:**

```bash
(umask 077; docker compose exec -T mysql sh -c 'MYSQL_PWD="$MARIADB_PASSWORD" exec mariadb-dump -u budgetpilot --single-transaction budgetpilot' > ~/budgetpilot-$(date +%F-%H%M).sql)
```

To restore, put the name of your backup in the first line, then paste the rest:

```bash
BACKUP=~/budgetpilot-2026-12-28-0915.sql
```

```bash
docker compose stop budgetpilot
tail -n 5 "$BACKUP" | grep 'Dump completed' &&
  docker compose exec -T mysql sh -c 'MYSQL_PWD="$MARIADB_PASSWORD" exec mariadb -u budgetpilot -e "DROP DATABASE IF EXISTS budgetpilot; CREATE DATABASE budgetpilot"' &&
  docker compose exec -T mysql sh -c 'MYSQL_PWD="$MARIADB_PASSWORD" exec mariadb -u budgetpilot budgetpilot' < "$BACKUP" &&
  docker compose up -d
```

On both engines the first command after the stop checks that the backup is
complete. If it is not, nothing is deleted: start the app again with
`docker compose up -d`, and use another backup.

The restore then empties the database. Without that, the
tables a newer version added would stay, and the next upgrade would fail
because they already exist. If the restore stops halfway, the app stays
stopped: run the block again.

`--single-transaction` is what makes the MySQL dump consistent without locking
the app out of its own tables. The password comes from the container itself, so
it is not in your shell history.

The `~/` in those paths is deliberate: the dump holds every account's data,
password hashes and encrypted two-factor secrets, so it does not belong in a
checkout of a public repository where one `git add -A` publishes it. Treat it
exactly like the SQLite file: same care, same place, not next to the compose
file.

Two things this backup does not contain, on any engine: `.env` (see the next
section, since the dump is useless without it) and the volume itself. Restoring
into a database whose schema is older than the dump is fine; the app runs
its migrations at the next start.

### The receipts

The files members attach to their transactions are not in the database, on any
engine. They are in `/data/receipts`, on the `budgetpilot_data` volume. If no
one uses [receipts](./using/receipts.md), that folder does not exist and there
is nothing to copy.

Copy the folder right after the database:

```bash
(umask 077; docker run --rm --volumes-from budgetpilot busybox:1.37 tar -C /data -cf - receipts > ~/budgetpilot-receipts-$(date +%F-%H%M).tar)
```

To put it back, with the name of your own file:

```bash
docker compose stop budgetpilot
docker compose up --no-start
docker run --rm -i --volumes-from budgetpilot busybox:1.37 tar -C /data -xf - < ~/budgetpilot-receipts-2026-12-28-0915.tar
docker compose up -d
```

`docker compose cp` is not enough here: the files it writes belong to `root`,
and the app could not read them.

A database restored without its receipts works. Each receipt whose file is
missing says so, and the member can bring the files back from their own export.
The reverse is safe too: the app never deletes a file because the database does
not know it.

Start the app with the volume mounted. A receipt deleted while its file is out
of reach is removed from the disk once the file is back, for 30 days. If the
member sent that file again in the meantime, one of the two copies stays.

### The encryption key

`TOTP_ENCRYPTION_KEY` lives in `.env`, never in the database. A database
backup does not contain it. Back it up separately, in a password manager or
wherever you keep your other secrets, and keep it out of the same archive as
the database copy.

That key encrypts five things at rest:

- two-factor (TOTP) secrets,
- bank connection credentials, for connectors that store any,
- the address a member's alerts are sent to,
- the browsers a member's alerts are shown in,
- the mail address a member asked to use for alerts, until its code comes back.

Restoring a database next to the wrong key plays out like this:

- With `TOTP_ENCRYPTION_KEY` unset, the app refuses to start. You cannot get
  this wrong quietly.
- With a different key, the app starts normally and every stored two-factor
  secret becomes unreadable. Nothing warns you at startup. The first time an
  affected user types a code, sign-in answers _Codes from your authenticator
  app can't be checked for this account any more. Use a recovery code._ and
  the log gets a `crypt_decrypt_fail` line with that user's pseudonym
  ([logs](./logging.md#crypt_decrypt_fail)). Alerts sent to a phone stop, and
  each member's alert settings ask for the address again.
- If you still have the old key, put it back and restart. Every two-factor
  setup works again, with nothing else to do.
- Otherwise, those users sign in with a **recovery code**. Recovery codes are
  hashed, not encrypted, so they survive a key change. Then, in **Settings**,
  each one turns two-factor off with their password and **a second recovery
  code**, and sets it up again. Their Settings page says so. A user signed
  out needs two unused codes: one to sign in, one to turn it off.
- A user with two-factor on and no recovery code left, or only one while
  signed out, cannot get back in from the app. A password reset does not clear
  two-factor. The way back is a
  [command on the server](./troubleshooting.md#i-lost-my-two-factor-device).
  The account and its data stay.
- Bank connections recover on their own: reconnect the bank from
  **Imports > Bank connections**.

There is no way to read the encrypted values back without the original key.
Losing it is permanent. See
[configuration](./configuration.md#the-three-secrets) for the other two
secrets and how they behave.

**If you pasted the `.env` block again to upgrade**, as an earlier README said,
your key changed. If you still have the old `.env` and nobody has set up
two-factor since, put its `TOTP_ENCRYPTION_KEY` back and restart. Otherwise,
two-factor users turn it off with recovery codes and set it up again, and
bank connections need reconnecting, as the list above describes. Restore any
line you had added by hand, such as `ORIGIN`, `PUBLIC_INSTANCE` or the database
settings: the block wrote only its own.

### The JSON export

In the app, **Settings** > **Data** > **Backup and restore** exports
everything belonging to _your_ account as a single JSON file: transactions,
categories, budgets, rules, net worth accounts, savings goals, recurring
payments and the exchange rates you typed. With receipts it is a zip, which
holds that JSON and the files. It does not hold your base
currency, which you set again in **Settings** > **Preferences** after a
restore, or the European Central Bank rates, which the app downloads again.

Importing it back is a **full replacement**, not a merge. It wipes that
account's current data and rebuilds it from the file. That's what makes it
the right tool for moving your data to a fresh instance, and the wrong tool
for merging two accounts.

It is one account, not the instance, so it is not a substitute for the
database backup above: it carries no other user's data, no password, no
two-factor secret and no session. From a user's side rather than an
operator's, the same two buttons are covered in
[exporting and restoring your data](./using/backup-restore.md), and what the
file holds and what the validator checks are in the
[backup reference](./reference/backup-restore.md).

## Moving to another machine

1. Back up the database as above: the file on SQLite, a dump on PostgreSQL
   or MySQL. Then back up [the receipts](#the-receipts).
2. Install BudgetPilot on the new machine, following
   [getting started](./getting-started.md), but stop before creating an
   account.
3. Copy your old `.env` across, or at minimum the same three secrets. A
   different `TOTP_ENCRYPTION_KEY` means every two-factor setup in the
   restored database is unreadable, permanently. See
   [the encryption key](#the-encryption-key). Then run `chmod 600 .env` on
   the new machine, because a copy does not always keep the file's mode.
   Keep its `COMPOSE_FILE` line, and copy the Compose files it names that the
   new machine lacks: the README block names the base file alone.
4. Start the app and, on PostgreSQL or MySQL, its database server:

   ```bash
   docker compose up -d --wait
   ```

5. Restore the database with the commands above for
   [SQLite](#the-whole-database-file-sqlite) or for
   [PostgreSQL or MySQL](#the-whole-database-on-postgresql-or-mysql), then
   [the receipts](#the-receipts).
6. Adjust `ORIGIN` if the URL changed.

## Logs

The server writes one JSON object per line. To follow it:

```bash
docker compose logs -f --no-log-prefix budgetpilot
```

To read only warnings and errors, pipe it through `jq` on the host:

```bash
docker compose logs --no-log-prefix budgetpilot | jq -cR 'fromjson? | select(.severity_number >= 13)'
```

The `fromjson?` skips the plain-text lines `prisma migrate deploy` prints at
start. The shipped Compose files keep at most five files of 10 MB per service
and delete the oldest first: that is a size bound, not an age bound. If an
error page showed you a reference, search the log for it: it is the line's
`budgetpilot.error.id`. [Logs](./logging.md) lists every event and field, and
how to set retention on a collector.

## Looking inside the container

`docker compose logs -f budgetpilot` is the tool, and it is unchanged.

Two things that used to work no longer do, because the runtime image now
contains node and the app and essentially nothing else (no shell, no
package manager, no `curl`, no `ls`):

```bash
docker compose exec budgetpilot sh          # no shell to start
docker compose exec budgetpilot npm run ... # no npm
```

This is deliberate. Anything that gets code execution inside the container
finds no interpreter and no tooling waiting for it, and the image is a good
deal smaller and carries far fewer packages that can turn up in a CVE feed.

What replaces them:

- **Run a script that ships with the app.** The entrypoint is `node`, so
  append what you want it to run:
  ```bash
  docker compose run --rm budgetpilot scripts/normalize-names.mjs --dry-run
  ```
- **Run a one-off snippet.** Same idea, with node's own flag:
  ```bash
  docker compose exec budgetpilot /nodejs/bin/node -e 'console.log(process.version)'
  ```
- **Poke at the filesystem or fix ownership.** Use any image that has the
  tools, mounting the same volume. This is how the upgrade `chown` above
  works:
  ```bash
  docker run --rm -v budgetpilot_budgetpilot_data:/data busybox ls -ln /data
  ```
- **Get a real shell to look around, on your own machine.** The base image
  has a debug variant that adds busybox. Never run it in production:
  ```bash
  docker run --rm -it --entrypoint /busybox/sh \
    gcr.io/distroless/nodejs26-debian13:debug-nonroot
  ```

## What the container is allowed to do

The shipped Compose files run the app with four restrictions. You don't need
to do anything about them. This section exists so they aren't a mystery if
you ever hit one.

| Setting                                  | What it means                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| `read_only: true`                        | The container's own filesystem cannot be written to at all             |
| `tmpfs: [/tmp]`                          | ...except `/tmp`, which is in RAM and disappears on restart            |
| `cap_drop: [ALL]`                        | No Linux capabilities: no raw sockets, no mounting, no changing owners |
| `security_opt: [no-new-privileges:true]` | Nothing inside can ever gain more privileges than it started with      |

**Your data is unaffected.** `/data` is a mounted volume, and mounted volumes
stay writable: that is where the SQLite database, and everything else the
app persists, lives.

The one thing to know: **`/data` has to be a real mount.** The shipped files
mount `budgetpilot_data:/data` for you. If you write your own compose file or
your own `docker run` and leave that out, the app now stops at startup and
says so, instead of failing later with a database error: the log's last line
is a `budgetpilot.boot.data_dir_read_only` event naming `/data`.

If you use PostgreSQL or MySQL, nothing in this section can affect you: the
app writes to the server, not to the container.

### Loosening a flag temporarily

If you're debugging something and need the container writable for a moment,
override it in a `docker-compose.override.yml` next to your compose file
rather than editing the shipped ones (which an update would overwrite):

```yaml
services:
  budgetpilot:
    read_only: false
```

Compose merges it by itself while `.env` has no `COMPOSE_FILE` line; with
one, add `:docker-compose.override.yml` at the end of it, then run
`docker compose up -d`. Delete the file, and that entry, when you're done. Note that
`docker compose down && docker compose up -d` starts from a clean container
either way, so most "let me write a file in there to test" instincts are
better served by the volume or by `docker compose logs`.

## Where your data actually is

|                          | Docker                                                       | No Docker                      |
| ------------------------ | ------------------------------------------------------------ | ------------------------------ |
| Database (SQLite)        | `budgetpilot_data` volume, mounted at `/data/budgetpilot.db` | `./dev.db` in the checkout     |
| Database (PostgreSQL)    | `postgres_data` volume, or your own server                   | your own server                |
| Database (MySQL)         | `mysql_data` volume, or your own server                      | your own server                |
| Copy before an update    | `budgetpilot_data` volume, beside the SQLite database        | none                           |
| Receipts                 | `budgetpilot_data` volume, in `/data/receipts`               | `./receipts` in the checkout   |
| Secrets and settings     | `.env` next to your compose file                             | `.env` in the checkout         |
| Ollama models (if AI on) | `ollama_data` volume                                         | wherever Ollama installed them |

Nothing else leaves the machine: no telemetry, no phone-home, no account on
anyone's server. The server makes five kinds of outbound request: it downloads
the European Central Bank reference rates once a currency other than EUR is in
use, unless `BP_EXCHANGE_RATES=off`
([exchange rates](./configuration.md#exchange-rates)); it asks for the prices of
investments once an administrator picked a source
([prices of investments](./configuration.md#prices-of-investments)); it calls the bank
provider when bank sync is on; it sends mail through your mail server, if you set one
([sending mail](./configuration.md#mail)); and it sends alerts to the browsers or the
push service of each member who asked for it
([alerts in the browser](./configuration.md#alerts-in-the-browser),
[through another app](./configuration.md#alerts-sent-through-another-app)). The
rates request sends no member data, a price request only codes of securities or of coins, with your key if you set one, and an alert says only how many are new unless
the member adds their details.

### Two database files

This applies only to a Docker install that started before the database file
was renamed, and only when its startup log has a
`budgetpilot.boot.two_databases` line. Both `/data/budgetpilot.db` and
`/data/dev.db` then hold a database, and BudgetPilot uses
`/data/budgetpilot.db`.

There are two ways to get here:

- **A version without the fix for
  [#957](https://github.com/NonoHM/budgetpilot/issues/957)** let a command run
  in the container create an empty `budgetpilot.db` beside your `dev.db`, and
  the next restart started using the new file. Your history is then most
  likely in `dev.db`, and `budgetpilot.db` holds only what was entered since.
- **You restored a backup** as `/data/budgetpilot.db`, following
  [Backups](#the-whole-database-file-sqlite). Then `budgetpilot.db` is the one
  you meant, and `dev.db` is the state you restored away from.

The line gives both sizes in bytes: the larger file usually holds more.
BudgetPilot cannot merge two databases. Keep the one with your history, and
enter again anything that exists only in the other.

1. Back up both files, with the app stopped:

   ```bash
   docker compose stop
   docker compose cp budgetpilot:/data/budgetpilot.db ./budgetpilot-new-$(date +%F-%H%M).db
   docker compose cp budgetpilot:/data/dev.db ./budgetpilot-old-$(date +%F-%H%M).db
   ```

2. Move `budgetpilot.db` aside, with its sibling files, so the app opens
   `dev.db`. Find the volume name with `docker volume ls`. The command fails
   rather than overwrite a `.unused` file left by an earlier run:

   ```bash
   docker run --rm -v <volume name>:/data busybox:1.37 sh -c 'for f in /data/budgetpilot.db /data/budgetpilot.db-journal /data/budgetpilot.db-wal /data/budgetpilot.db-shm; do if [ -e "$f" ]; then mv -n "$f" "$f.unused" && [ ! -e "$f" ] || exit 1; fi; done'
   docker compose up -d
   ```

   The startup log now has a `budgetpilot.boot.legacy_database_adopted` line.
   Sign in and look at your data.

3. Choose:
   - **Your history is there**: you are done. The app keeps using `dev.db`,
     and [Backups](#the-whole-database-file-sqlite) applies with that name.
   - **It is not**: put `budgetpilot.db` back and move `dev.db` aside:

     ```bash
     docker compose stop
     docker run --rm -v <volume name>:/data busybox:1.37 sh -c 'for f in /data/dev.db /data/dev.db-journal /data/dev.db-wal /data/dev.db-shm; do if [ -e "$f" ]; then mv -n "$f" "$f.unused" && [ ! -e "$f" ] || exit 1; fi; done; for f in /data/budgetpilot.db /data/budgetpilot.db-journal /data/budgetpilot.db-wal /data/budgetpilot.db-shm; do if [ -e "$f.unused" ]; then mv -n "$f.unused" "$f" && [ ! -e "$f.unused" ] || exit 1; fi; done'
     docker compose up -d
     ```

In both cases the warning is gone. The `.unused` files stay on the volume
until you delete them, and your copies from step 1 stay on the host: keep them
until you have entered again anything that exists only in the file you did not
keep.

## Uninstalling

**Back up first** if you might want the data again, as [Backups](#backups)
describes. The JSON export in Settings holds one account, and the next steps
delete every account. Then, in the folder that holds your Compose files:

1. [Check the list](#check-the-list). A partial list makes `down -v` leave
   volumes behind, the database included; a parent folder's list makes it
   delete another application's data.

2. Delete the containers and every data volume, the database and any downloaded
   Ollama models included:

   ```bash
   docker compose down -v
   ```

3. List the images:

   ```bash
   docker image ls
   ```

   Remove BudgetPilot's (`ghcr.io/nonohm/budgetpilot`, or the image built from
   your checkout), those of your overlays (`postgres`, `mariadb`, `caddy`,
   `ollama/ollama`) and `busybox`, unless another application uses them:
   `docker image rm` followed by the REPOSITORY:TAG, or by the IMAGE ID on a
   line whose tag is `<none>`.

4. Move what you want to keep out of the folder: the backup, if you wrote it
   there, and `.env`, whose `TOTP_ENCRYPTION_KEY` the backup needs. Then
   delete the folder.
