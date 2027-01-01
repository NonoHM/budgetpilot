# Read, filter and check the log

**Audience:** whoever runs the instance. **Type:** how-to.

Recipes for the everyday log tasks. If you have never read the log, start with
[Your first look at the logs](./logging-tutorial.md). The fields and events are in
[Logs](./logging.md).

The commands assume the folder that holds your Compose files and `.env`, whose `COMPOSE_FILE` line
names them; see [your Compose files](operations.md#your-compose-files).

The `jq` recipes need `jq`, a program that reads JSON. Install it with your system's package
manager. A line of the log is a JSON object, and `jq -R 'fromjson? | ...'` reads each line as text,
parses it, and skips the lines that are not JSON. Those lines are the database tool's output at
start. [Keep the lines that are not JSON](#keep-the-lines-that-are-not-json) says how to keep them.

## Read the log

- To print everything the container has kept:

  ```bash
  docker compose logs --no-log-prefix budgetpilot
  ```

- To follow the log as it is written, and stop with Ctrl+C:

  ```bash
  docker compose logs --no-log-prefix --follow budgetpilot
  ```

- To print only the lines from the last ten minutes:

  ```bash
  docker compose logs --no-log-prefix --since 10m budgetpilot
  ```

- To print only the last line:

  ```bash
  docker compose logs --no-log-prefix --tail 1 budgetpilot
  ```

  The output is one long line:

  ```text
  {"severity_text":"INFO","severity_number":9,"timestamp":"2026-10-03T16:32:28.591Z","event_name":"budgetpilot.request.not_found","trace_id":"203e35a691494747b3a8ade20c268b03","http.request.method":"GET","service.name":"budgetpilot","http.response.status_code":404,"budgetpilot.error.id":"203e35a6-9149-4747-b3a8-ade20c268b03","budgetpilot.log.schema":1,"budgetpilot.log.boot_id":"a5b43bf6-643a-4606-89bc-c88850c69ed3","budgetpilot.log.seq":9,"budgetpilot.log.prev":"66ed7a9a2126fd8f048e6e62178e5bbd241db91fe4bdadb1962c4c18a8f9cffe","body":"A request matched no page."}
  ```

`docker compose logs` shows only what Docker has kept for the current container. Recreating the
container, which `docker compose up -d` does after you change its configuration, discards the log of
the old one. Save a copy first when you want to keep it:

```bash
docker compose logs --no-log-prefix budgetpilot > budgetpilot-before-change.log
```

## Filter the log with jq

Each recipe below was run against a real instance. The output is what that run printed.

### Show errors only

To print every line at `ERROR` (17) or above:

```bash
docker compose logs --no-log-prefix budgetpilot | jq -cR 'fromjson? | select(.severity_number >= 17)'
```

```text
{"severity_text":"ERROR","severity_number":17,"timestamp":"2026-10-03T16:32:00.674Z","event_name":"budgetpilot.request.failed","trace_id":"15461b1bba154959b83acbb5dfcd8da5","http.request.method":"GET","http.route":"/net-worth","service.name":"budgetpilot","error.type":"PrismaClientKnownRequestError","budgetpilot.error.code":"P2021","http.response.status_code":500,"budgetpilot.error.id":"15461b1b-ba15-4959-b83a-cbb5dfcd8da5","budgetpilot.log.schema":1,"budgetpilot.log.boot_id":"a5b43bf6-643a-4606-89bc-c88850c69ed3","budgetpilot.log.seq":6,"budgetpilot.log.prev":"ebe4955d6b96b69a9d4611b5390bd038b66e384e8baa3670a82060222439a069","body":"A request failed on an unexpected error. The error id is the reference the visitor was shown."}
```

Use `>= 13` for warnings and above. The scale is `DEBUG` 5, `INFO` 9, `WARN` 13, `ERROR` 17 and
`FATAL` 21.

### Show one kind of event

To print the time and the request id of every "page not found":

```bash
docker compose logs --no-log-prefix budgetpilot | jq -cR 'fromjson? | select(.event_name == "budgetpilot.request.not_found") | [.timestamp, .trace_id]'
```

```text
["2026-10-03T16:31:32.689Z","b226d318b614407397c844c6ca99f14b"]
["2026-10-03T16:32:28.578Z","1dfc16dbea6049f5842e151b8b7a3070"]
["2026-10-03T16:32:28.585Z","56340424f98749d68d249bfcc5543d37"]
["2026-10-03T16:32:28.591Z","203e35a691494747b3a8ade20c268b03"]
```

Replace the event name with any name in [the event list](./logging.md#every-event).

### Show one error by its reference

An error page shows the visitor a reference. To print the line behind it, keep the reference in a
variable and search for it. Replace the value with the reference you were given.

```bash
REF=15461b1b-ba15-4959-b83a-cbb5dfcd8da5
```

```bash
docker compose logs --no-log-prefix budgetpilot | jq -cR --arg ref "$REF" 'fromjson? | select(.["budgetpilot.error.id"] == $ref) | [.event_name, .["http.route"], .["error.type"], .["budgetpilot.error.code"]]'
```

```text
["budgetpilot.request.failed","/net-worth","PrismaClientKnownRequestError","P2021"]
```

To print the whole line, end the filter after `select(.["budgetpilot.error.id"] == $ref)` and drop
the `-c` option, as the tutorial does.

### Show one request by its trace id

The `trace_id` is the reference without its dashes. To print the lines of one request from a
reference, convert it:

```bash
docker compose logs --no-log-prefix budgetpilot | jq -R --arg ref "$REF" 'fromjson? | select(.trace_id == ($ref | gsub("-"; "")))'
```

```text
{
  "severity_text": "ERROR",
  "severity_number": 17,
  "timestamp": "2026-10-03T16:32:00.674Z",
  "event_name": "budgetpilot.request.failed",
  "trace_id": "15461b1bba154959b83acbb5dfcd8da5",
  "http.request.method": "GET",
  "http.route": "/net-worth",
  "service.name": "budgetpilot",
  "error.type": "PrismaClientKnownRequestError",
  "budgetpilot.error.code": "P2021",
  "http.response.status_code": 500,
  "budgetpilot.error.id": "15461b1b-ba15-4959-b83a-cbb5dfcd8da5",
  "budgetpilot.log.schema": 1,
  "budgetpilot.log.boot_id": "a5b43bf6-643a-4606-89bc-c88850c69ed3",
  "budgetpilot.log.seq": 6,
  "budgetpilot.log.prev": "ebe4955d6b96b69a9d4611b5390bd038b66e384e8baa3670a82060222439a069",
  "body": "A request failed on an unexpected error. The error id is the reference the visitor was shown."
}
```

If you already have a `trace_id`, compare `.trace_id == "<value>"` directly.

### Count events by name

To count the lines of each event, most frequent first:

```bash
docker compose logs --no-log-prefix --since 10m budgetpilot | jq -r -R 'fromjson? | .event_name' | sort | uniq -c | sort -rn
```

```text
      4 budgetpilot.request.not_found
      1 sys_startup
      1 budgetpilot.request.failed
      1 budgetpilot.console.output
      1 budgetpilot.config.trusted_proxies_unset
      1 budgetpilot.config.origin_set
```

Change `--since 10m` to the window you want, or remove it to count everything the container kept.

A visitor can cause some events without signing in, so the server writes the first 20 of one event
per minute and then one `budgetpilot.log.suppressed` line with the count of the rest. When the
count above looks low, look for that line:
[Why repeats are summarised](./explanation/logging-design.md#why-repeats-are-summarised).

## Find the account or address behind a pseudonym

The log names an account and a client only by pseudonyms
([The client address and the account](./logging.md#the-client-address-and-the-account)). The
`log-pseudonym` command turns one back into what it names. It runs inside the container, which
already holds `RATE_LIMIT_HASH_SECRET` and the database, and computes the pseudonyms with the app's
own code under that secret.

- To print the email of the account behind a `budgetpilot.user.pseudonym`:

  ```bash
  docker compose exec budgetpilot /nodejs/bin/node scripts/log-pseudonym.mjs --user PSEUDONYM
  ```

  Replace `PSEUDONYM` with the 64 characters from the line. When no account matches, the command
  prints `No account has this pseudonym under the current secret.` and the three reasons it can
  have: the line predates a rotation of the secret, the account was deleted, or the line came from
  another instance.

- To print the pseudonym of an account, so that you can search the log for it:

  ```bash
  docker compose exec budgetpilot /nodejs/bin/node scripts/log-pseudonym.mjs --email
  ```

  At `Email:`, type the address and press Enter. The command refuses an email written after
  `--email`: other users of the server can read a command line with `ps`, and your shell keeps it
  in its history.

- To check whether a line came from an address you see in the web server's access log, compare
  its `budgetpilot.client.pseudonym` with:

  ```bash
  docker compose exec budgetpilot /nodejs/bin/node scripts/log-pseudonym.mjs --address ADDRESS
  ```

  Replace `ADDRESS` with the address alone, without a port.

- To compare a `budgetpilot.client.subnet_pseudonym`:

  ```bash
  docker compose exec budgetpilot /nodejs/bin/node scripts/log-pseudonym.mjs --subnet ADDRESS --prefix WIDTH
  ```

  Replace `WIDTH` with the line's `budgetpilot.client.subnet_prefix_length`, not with your current
  `BP_RATE_LIMIT_IPV6_PREFIX`: a line written before you changed the setting then still matches.

To print every line from one address, keep its pseudonym in a variable and search for it. The
`&&` stops the search when the command refuses the address, since an empty search would match
every line:

```bash
p=$(docker compose exec budgetpilot /nodejs/bin/node scripts/log-pseudonym.mjs --address 203.0.113.7) && docker compose logs --no-log-prefix budgetpilot | grep -F "$p"
```

The command prints one value and nothing else. It exits with `0` when it printed one, `1` when no
account matched, and `2` when it refused its input or could not read the secret or the database,
with the reason on the error output. Node also exits with `1` when it cannot load the command; it
then prints an error that names a module, not `No account`.

Outside Docker, run it from the checkout with your `.env`:
`node --env-file=.env scripts/log-pseudonym.mjs --address ADDRESS`.

### When an address matches nothing

The app hashes the address it decided the client has, which is not always the one your web server
logged:

- `TRUSTED_PROXIES` is not set. The app then sees every request come from the proxy, and every line
  carries the proxy's pseudonym. Set it as [Reverse proxy](./reverse-proxy.md) describes.
- The proxy is trusted but sends no `X-Forwarded-For` header. The app hashes the proxy's address.
- The client's own address is inside `TRUSTED_PROXIES`, for example a machine on the same network
  as the proxy when you trust that network's whole range. The app skips every address it trusts and
  hashes the proxy's.
- The app trusts fewer proxies than your web server does, for example behind a CDN. The app hashes
  the last address it does not trust, such as the CDN's.
- A forwarded address the app cannot read. The app hashes the proxy's address.
- An IPv6 client reaching a Compose network that has no IPv6. Docker's port proxy forwards it, so
  the web server and the app both see the network's gateway and neither has the client's address.
  See [Visitors who share one address](./reverse-proxy.md#visitors-who-share-one-address).

The spelling matters in three cases:

- An IPv6 address written with a port and without brackets, such as `2001:db8:1:2::5:4431`, reads
  either as a whole address or as an address and a port. When both readings share their first 64
  bits, the app hashed the whole text, so try the whole text too. When they do not, the app could
  not read it and hashed the proxy's address.
- A link-local address carries its interface, such as `fe80::1%eth0`. Give it with the interface.
- A client behind NAT64 arrives as an address in `64:ff9b::/96`, such as `64:ff9b::c000:20a`. Give
  that form to `--address`. Its subnet label is its IPv4 client's: `--subnet 192.0.2.10 --prefix 32`.

### Read lines written under a previous secret

Rotating `RATE_LIMIT_HASH_SECRET` changes every pseudonym. To read a line written before the
rotation, give the command the old secret without writing it on the command line:

1. Read the old secret into your shell without displaying it, then paste it and press Enter:

   ```bash
   read -rs RATE_LIMIT_HASH_SECRET && export RATE_LIMIT_HASH_SECRET
   ```

2. Run the command with `-e RATE_LIMIT_HASH_SECRET`, which passes your shell's value to it:

   ```bash
   docker compose exec -e RATE_LIMIT_HASH_SECRET budgetpilot /nodejs/bin/node scripts/log-pseudonym.mjs --user PSEUDONYM
   ```

   If your install gives the secret as a file ([`RATE_LIMIT_HASH_SECRET_FILE`](./configuration.md#secrets-in-files)),
   also add `-e RATE_LIMIT_HASH_SECRET_FILE=`, which empties the file setting for this one command so
   the old secret is the only one set.

3. Remove the old secret from your shell:

   ```bash
   unset RATE_LIMIT_HASH_SECRET
   ```

After a routine rotation, keep the old secret offline, away from the server, for as long as you keep
the logs written under it. After a leak, destroy it: it no longer protects those lines from whoever
holds the leaked copy, and keeping it is one more place it can leak from.

## Find what an account lost

Every deletion a member or an admin makes writes a `sensitive_delete` line, and every export writes
a `sensitive_read` line. A line names the account by its pseudonym and says what went, never what it
contained. To list the deletions and exports of one account:

1. Print the account's pseudonym:

   ```bash
   docker compose exec budgetpilot /nodejs/bin/node scripts/log-pseudonym.mjs --email
   ```

   At `Email:`, type the account's address and press Enter. If the account no longer exists, the
   command cannot find it: take the pseudonym from the line that recorded its deletion instead.

2. Print every deletion and export that names the account, as the actor or as an admin's target,
   with the summaries of repeated ones:

   ```bash
   docker compose logs --no-log-prefix budgetpilot | jq -cR --arg p PSEUDONYM 'fromjson? | select(.["budgetpilot.user.pseudonym"] == $p or .["budgetpilot.target.user_pseudonym"] == $p) | select((.event_name | IN("sensitive_delete", "sensitive_read")) or (.["budgetpilot.log.suppressed_event"] | IN("sensitive_delete", "sensitive_read"))) | [.timestamp, .event_name, .["budgetpilot.data.operation"] // .["budgetpilot.data.export"], .["budgetpilot.data.scope"], .["budgetpilot.data.transactions_deleted"] // .["budgetpilot.data.transactions_exported"], .["budgetpilot.log.suppressed_count"]]'
   ```

   Replace `PSEUDONYM` with the 64 characters the first step printed. Each output line gives the
   time, the event, the operation or export, the scope, the transaction count, and, on a summary
   line, how many lines it stands for:

   ```text
   ["2026-10-27T21:44:43.824Z","sensitive_read","backup","account_records","100-999",null]
   ["2026-10-27T21:44:43.824Z","sensitive_delete","delete_transaction","transaction","1",null]
   ["2026-10-27T21:44:43.824Z","sensitive_delete","restore","account_records","0",null]
   ["2026-10-27T21:45:43.824Z","budgetpilot.log.suppressed","delete_transaction","transaction","1",5]
   ```

   This run deleted 25 transactions one by one in under a minute and printed 20 identical
   `delete_transaction` lines, shortened here to one. The last line stands for the 5 deletions past
   that limit.

3. Read the scope before the count. `account` and `account_records` mean every record of the
   account went, whatever the transaction count says. [Every event](./logging.md#sensitive_delete)
   lists what each scope covers.

What to do about a deletion the member did not make is under
[What to do](./logging.md#what-to-do).

## Keep the lines that are not JSON

Dropping the lines that `jq` cannot parse hides the database tool's output. That output is where a
failed migration explains itself. To keep every line, print the unparsable ones as a `plain` value:

```bash
docker compose logs --no-log-prefix budgetpilot | jq -cR 'fromjson? // {plain: .}' | head -n 3
```

```text
{"plain":"Loaded Prisma config from prisma.config.ts."}
{"plain":""}
{"plain":"Prisma schema loaded from prisma/schema.prisma."}
```

On an instance whose log held 186 lines, `docker compose logs --no-log-prefix budgetpilot | wc -l`
printed 186. The command that skips the plain lines (`jq -cR 'fromjson?'`) printed 9 lines, and the
one above (`jq -cR 'fromjson? // {plain: .}'`) printed all 186. Put `wc -l` at the end of each
command to get your own three figures.

To print only the lines that are not BudgetPilot's:

```bash
docker compose logs --no-log-prefix budgetpilot | grep -v '^{'
```

## Check that the log rotates

The shipped Compose files tell Docker to keep at most five files of 10 MB for BudgetPilot. To see
what Docker applies to the running container:

```bash
docker inspect --format '{{json .HostConfig.LogConfig}}' budgetpilot
```

```text
{"Type":"json-file","Config":{"max-file":"5","max-size":"10m"}}
```

`json-file` is Docker's default log driver. `max-size` is the size of one file and `max-file` is how
many Docker keeps, so this instance keeps at most 50 MB and deletes the oldest data first. This is a
bound on size, not on age. If `Type` is something else, or `Config` is empty, the container was not
started from a shipped Compose file, and the log grows without a bound.

## Change the size bound

1. Create a file named `docker-compose.logging.yml` next to your Compose file, with the new bound.
   This one keeps three files of 20 MB.

   ```yaml
   services:
     budgetpilot:
       logging:
         options:
           max-size: '20m'
           max-file: '3'
   ```

1. Save a copy of the current log, because the next step recreates the container.

   ```bash
   docker compose logs --no-log-prefix budgetpilot > budgetpilot-before-change.log
   ```

1. Add `docker-compose.logging.yml` to the `COMPOSE_FILE` line in `.env`, after the files already
   there, then start the container.

   ```dotenv
   COMPOSE_FILE=docker-compose.prebuilt.yml:docker-compose.logging.yml
   ```

   On a source checkout, the line starts with `docker-compose.yml`. A `docker-compose.override.yml`, if you have one, stays last.

   ```bash
   docker compose up -d
   ```

1. Check what Docker now applies.

   ```bash
   docker inspect --format '{{json .HostConfig.LogConfig}}' budgetpilot
   ```

   ```text
   {"Type":"json-file","Config":{"max-file":"3","max-size":"20m"}}
   ```

Keep `docker-compose.logging.yml` in that line. Without it, Compose goes back to the shipped bound
and recreates the container again.

## Change the log level

`BP_LOG_LEVEL` sets the lowest severity written: `debug`, `info` (the default) or `warn`. There is no
`error` value, so the startup and crash lines can never be hidden.

1. Add the setting to the `.env` file next to your Compose file.

   ```text
   BP_LOG_LEVEL=warn
   ```

1. Save a copy of the log, then recreate the container.

   ```bash
   docker compose logs --no-log-prefix budgetpilot > budgetpilot-before-change.log
   docker compose up -d
   ```

1. Check the result. Ask for a page that does not exist, then list the severity and event name of
   the lines from the last 30 seconds:

   ```bash
   curl -s -o /dev/null http://localhost:3000/missing
   docker compose logs --no-log-prefix --since 30s budgetpilot | jq -cR 'fromjson? | [.severity_text, .event_name, .["budgetpilot.config.log_level"]]'
   ```

   ```text
   ["WARN","sys_startup","warn"]
   ["WARN","budgetpilot.config.origin_set",null]
   ["WARN","budgetpilot.config.trusted_proxies_unset",null]
   ["WARN","budgetpilot.config.log_level_changed","warn"]
   ["WARN","budgetpilot.console.output",null]
   ```

   The "page not found" is `INFO`, so it is not written. The startup lines are all `WARN`, so they
   are. Among them, the server states at each start that the level differs from its default
   (`budgetpilot.config.log_level_changed`).

To go back, delete the line from `.env`, save a copy of the log and run `docker compose up -d` again.

## Check that no line was removed or edited

Each line carries its number (`budgetpilot.log.seq`) and the SHA-256 hash of the line before it
(`budgetpilot.log.prev`). A script can check both on a copy of the log. The numbering restarts at 1,
under a new `budgetpilot.log.boot_id`, at every start of the server, so the script checks each start
on its own. If sealing is on, [verify the copy](#verify-a-copy-of-the-log) instead: that command
checks the chain as well.

1. Save the log to a file.

   ```bash
   docker compose logs --no-log-prefix budgetpilot > capture.log
   ```

1. Save this script as `verify_chain.py`. It needs Python 3 and nothing else.

   ```python
   #!/usr/bin/env python3
   """Check the BudgetPilot log chain in a captured log. Usage: verify_chain.py FILE"""
   import hashlib
   import json
   import sys

   ZERO = "0" * 64
   SEQ, PREV, BOOT = "budgetpilot.log.seq", "budgetpilot.log.prev", "budgetpilot.log.boot_id"

   problems = []
   skipped = 0
   boots = {}  # boot_id -> what has been seen of that start of the server
   order = []

   with open(sys.argv[1], "rb") as handle:
       lines = handle.read().split(b"\n")
   if lines and lines[-1] == b"":
       lines.pop()  # the newline that ends the file is not a line

   for number, raw in enumerate(lines, start=1):
       try:
           record = json.loads(raw)
           boot, seq, prev = record[BOOT], record[SEQ], record[PREV]
       except (ValueError, KeyError, TypeError):
           skipped += 1  # not one of ours, such as prisma migrate deploy's text
           continue
       state = boots.get(boot)
       if state is None:
           order.append(boot)
           if seq != 1:
               print(f"note: boot {boot} starts at seq {seq}, so earlier lines are not in this file")
           elif prev != ZERO:
               problems.append(f"line {number}: first line of boot {boot} should carry 64 zeros in prev")
           state = boots[boot] = {"first": seq, "last": seq, "lines": 0, "hash": None}
       else:
           if seq != state["last"] + 1:
               problems.append(
                   f"line {number}: seq jumps from {state['last']} to {seq}, "
                   f"so {seq - state['last'] - 1} line(s) are missing before it"
               )
           if prev != state["hash"]:
               if seq == state["last"] + 1:
                   problems.append(
                       f"line {number}: prev does not match line {state['number']} (seq {state['last']}), "
                       "so that line was changed after it was written"
                   )
               else:
                   problems.append(f"line {number}: prev does not match the line before it")
       state["last"], state["number"] = seq, number
       state["lines"] += 1
       state["hash"] = hashlib.sha256(raw).hexdigest()

   for boot in order:
       s = boots[boot]
       print(f"boot {boot}: {s['lines']} lines, seq {s['first']} to {s['last']}")
   print(f"{skipped} line(s) skipped because they are not BudgetPilot log lines")
   for problem in problems:
       print("PROBLEM", problem)
   print("chain intact" if not problems else f"{len(problems)} problem(s) found")
   sys.exit(1 if problems else 0)
   ```

   The hash is taken over each line as written, without its closing newline, which is what the
   server hashes.

1. Run it.

   ```bash
   python3 verify_chain.py capture.log
   ```

   For a log that has not been touched, it prints:

   ```text
   boot 917d7fb1-0a3d-47be-83ca-d758710274f4: 26 lines, seq 1 to 26
   177 line(s) skipped because they are not BudgetPilot log lines
   chain intact
   ```

   The exit status is 0. A log with several starts in it lists each one:

   ```text
   boot 917d7fb1-0a3d-47be-83ca-d758710274f4: 26 lines, seq 1 to 26
   boot 69b74857-f687-4cf6-952a-ffd103b3ba5d: 5 lines, seq 1 to 5
   186 line(s) skipped because they are not BudgetPilot log lines
   chain intact
   ```

   A file that starts in the middle of a start, such as the output of `--tail 4`, is checked from its
   first line on, and the script says so:

   ```text
   note: boot 69b74857-f687-4cf6-952a-ffd103b3ba5d starts at seq 2, so earlier lines are not in this file
   boot 69b74857-f687-4cf6-952a-ffd103b3ba5d: 4 lines, seq 2 to 5
   0 line(s) skipped because they are not BudgetPilot log lines
   chain intact
   ```

### Check that the script finds a removed or edited line

A check that has never reported a problem has not been shown to work. Make damaged copies of your
capture and run the script on each. The commands below remove the line numbered 10 and, in another
copy, change a status code in the line numbered 15. They apply to a capture that has at least 16
numbered lines whose 15th is a "page not found".

```bash
sed '/"budgetpilot.log.seq":10,/d' capture.log > deleted.log
sed '/"budgetpilot.log.seq":15,/s/"http.response.status_code":404/"http.response.status_code":200/' capture.log > edited.log
python3 verify_chain.py deleted.log
python3 verify_chain.py edited.log
```

On the capture above, the script printed this for the copy with a line removed, and exited with
status 1:

```text
boot 917d7fb1-0a3d-47be-83ca-d758710274f4: 25 lines, seq 1 to 26
177 line(s) skipped because they are not BudgetPilot log lines
PROBLEM line 187: seq jumps from 9 to 11, so 1 line(s) are missing before it
PROBLEM line 187: prev does not match the line before it
2 problem(s) found
```

For the copy with a line edited:

```text
boot 917d7fb1-0a3d-47be-83ca-d758710274f4: 26 lines, seq 1 to 26
177 line(s) skipped because they are not BudgetPilot log lines
PROBLEM line 193: prev does not match line 192 (seq 15), so that line was changed after it was written
1 problem(s) found
```

The line numbers are positions in the file, counting the lines that are not JSON. The script does not
point at the damaged line itself: it points at the line after it, which is the one whose `prev` no
longer matches.

### What a problem means, and what the check cannot see

- **A gap in `seq`** means one or more lines are missing between two that are there.
- **A `prev` that does not match** means the line before it was changed after it was written, or a
  line was removed or inserted before this one.
- **Both on the same line** is what a removal looks like, as in the first example above.

The chain has no secret key, so it protects against someone changing a copy of the log, not against
someone who controls the machine. It cannot detect:

- **A change to the last line of a capture.** Nothing follows it to disagree. In the capture above,
  the last numbered line is 26. Changing a value in that line only
  (`sed '/"budgetpilot.log.seq":26,/s/"budgetpilot.log.suppressed_count":9/"budgetpilot.log.suppressed_count":1/' capture.log > edited-last.log`)
  made the script print `chain intact` and exit with status 0. Keep a later capture to confirm the
  end of an earlier one.
- **Lines cut off the end.** A capture that stops early is still a valid chain.
- **Lines before the start of a capture.** The script only says that the capture starts at a line
  other than 1.
- **A rewrite of the whole file.** Whoever can write the file can recompute every hash.

For the last case, the copy that matters is the one held somewhere the host cannot change. See
[Send the log to a collector](./logging-collectors.md).

## Seal the log

Each line carries its number (`budgetpilot.log.seq`) and the SHA-256 hash of the line before it
(`budgetpilot.log.prev`). That chain has no key, so anyone who edits a copy can recompute it. With
`BP_LOG_SEAL=on`, the server also signs the log as it writes it: every `BP_LOG_SEAL_INTERVAL`
seconds (900, that is 15 minutes, by default) when lines were written, and when it stops, it writes
a `budgetpilot.log.checkpoint` line. A checkpoint is a timestamped ML-DSA-44 signature over the
lines written since the previous one, in the C2SP checkpoint format. The verify command checks the
signatures and the chain together.

### Turn sealing on

1. Add the setting to the `.env` file next to your Compose file.

   ```text
   BP_LOG_SEAL=on
   ```

1. Recreate the container.

   ```bash
   docker compose up -d
   ```

   On its first start with sealing on, the server creates a key in `/data/log-seal`, inside the data
   volume, and writes its verification key beside it as `verification.vkey`.

1. Check that sealing started. This prints the 8-character ID of the key:

   ```bash
   docker compose logs --no-log-prefix budgetpilot | jq -rR 'fromjson? | select(.event_name == "budgetpilot.log.seal_started") | .["budgetpilot.log.seal.key_id"]'
   ```

   If it prints nothing, look for `budgetpilot.log.seal_unavailable` in the log: the server could
   not use the key, and writes every line unsealed. [What to do](./logging.md#what-to-do) says how
   to fix each reason.

### Seal the log without Docker

If you run `node build` yourself, set `BP_LOG_SEAL=on` and `BP_LOG_SEAL_DIR` in the server's
environment. Only the Docker image sets the directory for you, so without it the start logs
`budgetpilot.log.seal_unavailable` with the reason `dir_unset`. The directory must exist, and the
user that runs the server must be able to write it. The server keeps its key and
`verification.vkey` there. Send the server's standard output to a file, and check it with the same
`jq` filter as above. To verify, run `node scripts/log-seal.mjs verify --vkey "$(cat verification.vkey)" < capture.log`
from the repository root, with the Node version in `.nvmrc`.

### Keep the verification key somewhere else

The verification key is public: anyone may see it, and it cannot sign anything. Copy it off the
machine, so that someone who later takes over the host cannot replace it with their own.

```bash
docker compose cp budgetpilot:/data/log-seal/verification.vkey ./verification.vkey
```

Keep the file with your backups, or on another machine. The key ID is the 8 characters between the
first two `+` signs of the file; write it down to recognise the key later.

### Change the key

Replace the key when it may have been copied. Delete the key file alone and keep the rest of the
seal directory, so that the next start still links to the last one:

1. Copy the current verification key off the machine, as in
   [Keep the verification key somewhere else](#keep-the-verification-key-somewhere-else). Lines
   signed before the change can be verified only with it.
1. Delete the key file. The image has no shell, so its own Node deletes it.

   ```bash
   docker compose exec budgetpilot /nodejs/bin/node -e "require('node:fs').rmSync('/data/log-seal/key.pem')"
   ```

1. Restart the container. The server creates a new key and writes a new `verification.vkey`.

   ```bash
   docker compose restart budgetpilot
   ```

1. Copy the new verification key off the machine.

To verify a copy that spans the change, give both keys, each with its own `--vkey`. Do not delete
the whole directory: the next start then links to nothing, and a copy that spans the change reads
`unverified`.

### Verify a copy of the log

1. Save the log to a file. The command needs each line exactly as the server wrote it, so keep
   `--no-log-prefix`. A copy from a collector works if the collector keeps the original line.

   ```bash
   docker compose logs --no-log-prefix budgetpilot > capture.log
   ```

1. Run the check inside the container, with the verification key you kept.

   ```bash
   docker compose exec -T budgetpilot /nodejs/bin/node scripts/log-seal.mjs verify --vkey "$(cat verification.vkey)" < capture.log
   ```

   For a log that has not been touched, it prints a report like this one, and exits with status 0:

   ```text
   status: verified
   lines read: 30
   lines not from the writer: 1
   starts: 2
   checkpoints verified: 3
   lines no checkpoint covers: 6
   newest checkpoint signed at: 2026-10-28T09:05:15.000Z
   host 6e49dbbb59d4: 6 line(s) after its newest checkpoint, signed at 2026-10-28T09:05:15.000Z
   ```

   The 6 lines after the newest checkpoint are the ones the running server wrote since then. They
   are not sealed yet, so they are not evidence. If the instance changed its key, give each
   verification key with its own `--vkey`.

| Status       | Exit status | What it means                                                                                                                                                                                                          |
| ------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verified`   | 0           | Every line is covered by a checkpoint signed by your key, apart from the newest lines and, after rotation, the first lines of the copy.                                                                                |
| `broken`     | 1           | The copy contradicts a signature: a line was removed, edited or moved within its start, a checkpoint is missing or is not signed by a key you gave, or a start was removed. Each `BREAK` line names the line it found. |
| `unverified` | 3           | Nothing contradicts a signature, but some lines or starts are not covered. The list after this table gives each case.                                                                                                  |
| `nothing`    | 2           | No checkpoint verified: sealing was off or unavailable, or the copy holds no checkpoint whose lines are all in it, such as a short copy cut by rotation. Also the status of a command it could not run.                |

A copy reads `unverified` when it holds any of these:

- A start with sealing off.
- A start that stopped without its last checkpoint, such as after a crash.
- A start whose first lines are missing although it is not the first start in the copy.
- A start that links to a start the copy does not hold, such as a copy of one container when two
  share the seal directory.
- A start that links to nothing although the copy holds an earlier sealed start: a restart before
  the first checkpoint was written, or a seal directory that was emptied.
- A start that continues a state restored from a backup.

### Check that the command finds a removed line

A check that has never reported a problem has not been shown to work. Remove one line from a copy
of your capture and run the check on it.

```bash
sed '6d' capture.log > deleted.log
docker compose exec -T budgetpilot /nodejs/bin/node scripts/log-seal.mjs verify --vkey "$(cat verification.vkey)" < deleted.log
```

On the capture above, it printed this and exited with status 1:

```text
status: broken
lines read: 29
lines not from the writer: 1
starts: 2
checkpoints verified: 2
lines no checkpoint covers: 6
newest checkpoint signed at: 2026-10-28T09:05:15.000Z
host 6e49dbbb59d4: 6 line(s) after its newest checkpoint, signed at 2026-10-28T09:05:15.000Z
BREAK chain at line 6
BREAK root at line 8
```

The `chain` break is the line after the gap. The `root` break is the checkpoint that covered the
removed line: it no longer matches the lines in the copy, even if someone recomputes the chain.

### What sealing cannot show

- **The newest lines, and the first lines of a cut copy.** Lines after a start's last checkpoint,
  and the lines before the first checkpoint of a copy cut by rotation, are not evidence, and
  deleting them shows nowhere. The interval is the window in which the newest lines stay unsealed.
- **Anything after a takeover.** Someone who controls the host holds the key and can sign what they
  write, so only a copy kept elsewhere before then is evidence.
- **The time.** The signed time is the host's clock, so a clock set wrong signs a wrong time.
- **A copy cut back to an earlier checkpoint.** Someone can remove everything after any checkpoint,
  whole starts included, and rewrite the newest lines that no checkpoint covers yet so that they
  follow it. It shows only as the newest signed time lagging behind the clock, so compare that time
  with when you took the copy.
- **The order of two starts' lines.** Each start's lines are sealed in their own order, not against
  another start's: lines of two starts mixed together, each start keeping its own order, still
  verify. Each line keeps its own `time`. With a copy cut by rotation as well, the copy's first
  start can be cut later than the checkpoint a newer start links to.
- **A start removed while two containers share one seal directory.** When two containers write to
  the same seal directory at the same time, removing all of one container's start from a merged
  copy can still read `verified`. Give each container that runs alongside another its own
  `BP_LOG_SEAL_DIR`, and verify with each directory's key.
- **A copy with nothing kept elsewhere.** Sealing then shows edits by people without the key, and
  nothing more: ship the log to a collector on another machine as well.

See [Send the log to a collector](./logging-collectors.md).

---

If you use an instance someone else runs, [what the security log records about you](./using/security-logging.md)
is the page written for you.
