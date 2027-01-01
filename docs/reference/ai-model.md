# The local model connection

For operators and security reviewers. Members have nothing to set up: see
[your account and settings](../using/account.md).

One thing calls a model: the assistant, when a member asks it a question
([#1995](https://github.com/NonoHM/budgetpilot/issues/1995)). It is off until an operator sets
`LLM_ENABLED=true`, and **no screen offers it yet**. The dashboard's AI advice was removed in 1.3
([#1010](https://github.com/NonoHM/budgetpilot/issues/1010)), for the reasons the decision record
gives ([#1009](https://github.com/NonoHM/budgetpilot/issues/1009)). The rule-based
Insights card on the dashboard never used a model and is unchanged.

The model runs on a server the operator chooses: Ollama, or
a server that speaks the OpenAI-compatible protocol, such as vLLM or llama.cpp. The connection is its
settings, its host allowlist and the model pin. This page describes it,
for an operator reading an `.env` and for a reviewer checking what the
repository still holds.

The code that answers a member's question is in `src/lib/server/assistant/`, the one module allowed to
use the connection. The route `/assistant` reaches it, for a signed-in member. An access token does
not open that route. What it holds and what it does not is in the
[AISVS map](./aisvs-map.md#the-assistant-before-its-screen).

## What an operator sees

- **Settings.** Every `LLM_*` and `BP_LLM_*` setting is still accepted and
  still checked at start, so an `.env` written for 1.2 starts the same way.
  They decide how the assistant reaches its model. The
  [configuration reference](../configuration-reference.md#ai-connection) lists
  them.
- **Settings page.** The AI switches and the « Local AI » status are gone.
- **Database.** The two columns that held each member's AI switches stayed in
  1.3, read by nothing. 1.4 stopped writing them
  ([#1011](https://github.com/NonoHM/budgetpilot/issues/1011)), and 1.5 drops
  them ([#1195](https://github.com/NonoHM/budgetpilot/issues/1195)). To go
  back to an earlier version, restore the backup taken before the upgrade, as
  [rolling back a bad release](../operations.md#rolling-back-a-bad-release)
  describes.
- **Compose overlay.** `docker-compose.ai.yml` still starts an Ollama service
  and turns the connection on. Until a screen offers the assistant, there is
  no reason to add the overlay.

## Who decides what reaches the model

| Who          | Decides                                                                                       | Default                                                      |
| ------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| The operator | Whether there is an assistant, and which server runs its model: `LLM_ENABLED`, `LLM_BASE_URL` | Off                                                          |
| Each member  | Whether their own questions are answered                                                      | On when the model runs on this machine, off when it does not |

When the model server is not on this machine, a member agrees before the first question, and the
server is named. **A server named without a dot is the exception**: listed in `LLM_HTTP_PERMITTED_HOSTS`, it
counts as this machine, even if it is another one on your network, and nobody is asked. That agreement is for that host name alone: if `LLM_BASE_URL` later names another host,
the member is asked again. What counts as this machine is in
[A model server on another machine](#a-model-server-on-another-machine).

- **Stored.** One column, `User.assistantChoice`: empty, `off`, or the host agreed to. No question and
  no answer is stored. The backup a member exports does not hold the choice, so restoring it changes nothing
  about it. Restoring the operator's copy of the database brings back the choices it held.
- **Turning it off** stops the question being answered at that moment. So does deleting the account.
  Signing out elsewhere or replacing the password does not: that question finishes, in the browser that
  asked it.
- **Attempts.** A member may try twelve times a minute, counted from their first try, and ask `BP_LLM_USER_HOURLY` questions an hour.

## What the connection asks of a model

The requirements a caller inherits. Each is a property of the code in
`src/lib/server/insights/local-llm.ts`, not of a model.

| Requirement                                                        | What the connection does about it                                                                                                                                 |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Answers over `/api/chat` on Ollama, or over `/v1/chat/completions` | `LLM_PROVIDER` is `ollama` or `openai-compatible`. See « Other model servers ».                                                                                   |
| Honours a JSON schema, for a call that gives one                   | The schema is sent with the request, and the answer is validated against it; anything else is refused.                                                            |
| Asks for a tool in the protocol's own field, for a conversation    | A tool nobody declared, arguments outside the tool's schema or more calls than allowed refuse the whole answer.                                                   |
| Fits its answer in the caller's ceiling                            | Sent as `num_predict` (`max_tokens` on the other protocol). The caller derives it from the largest answer its schema admits, never from a chosen number.          |
| Suppresses reasoning when told to                                  | `think: false` (`reasoning_effort: none` on the other protocol) is sent on every request, to every model.                                                         |
| Lists the model on `/api/tags`, locally                            | Read before and after every generation, for the model's digest and format. `/v1/models` on the other protocol, read before. See « Refusals before a generation ». |
| Answers within a byte bound                                        | The connection stops reading at a bound derived from the caller's schema or ceiling. See « How much the connection reads ».                                       |

The ceiling is the caller's because a fixed number outlives the schema it was
sized for: a literal 512 cut every complete answer short until it was replaced
by a derived figure ([#524](https://github.com/NonoHM/budgetpilot/issues/524)).

Reasoning is suppressed because a reasoning model spends its reasoning out of
the same token budget as the answer. Measured on `qwen3.5:4b-q8_0` under Ollama
0.32.5, the same prompt stopped at the ceiling with no answer at all without
`think: false`, and finished in 282 tokens with it
([#527](https://github.com/NonoHM/budgetpilot/issues/527)). An Ollama too old
to know the field ignores it without an error.

## Other model servers

`LLM_PROVIDER=openai-compatible` speaks the OpenAI-compatible protocol instead of
Ollama's own. It was checked on 2027-01-01 with vLLM 0.29.0 and llama.cpp b13880, each
with one small model: an answer under a schema, a tool call, the answer after the
tool's result, a wrong key and a wrong model name. Another server that speaks this protocol
may work, but was not tried.

For a vLLM server on the same machine as the app, set these in `.env`:

```dotenv
LLM_ENABLED=true
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=http://127.0.0.1:8000
LLM_MODEL=the-name-the-server-lists
```

- **Address.** `LLM_BASE_URL` may end with `/v1` or not.
- **Hosts.** The allowlist applies as it does for Ollama. A server in another container needs its
  name in `LLM_ALLOWED_HOSTS`, and in `LLM_HTTP_PERMITTED_HOSTS` if it has no TLS.
- **Key.** If the server was started with a key, set `BP_LLM_API_KEY`, or
  `BP_LLM_API_KEY_FILE` with the path of a [file](../configuration.md#secrets-in-files). The
  key goes to the host in `LLM_BASE_URL` and to no other, and is not sent with `LLM_PROVIDER=ollama`. If that
  host is on another machine, its address must be `https`, or the app refuses to start.
- **Tools on vLLM.** Start it with `--enable-auto-tool-choice` and the
  `--tool-call-parser` of your model.
- **Model name.** It must be exactly one that `/v1/models` lists. llama.cpp answers
  under any name with the model it loaded, so the connection checks the list first.

Do not add `docker-compose.ai.yml`: that overlay runs Ollama and always connects to it.

Three checks are weaker than with Ollama:

- **No digest.** The list names models and nothing that identifies their weights. The app
  refuses to start with `BP_LLM_MODEL_DIGEST` and this protocol together. Pin the
  model where the server starts, for example with vLLM's `--revision`.
- **No sign of a forwarded model.** Ollama marks a model that runs on ollama.com, and the
  connection refuses it. This protocol has no such mark. For an Ollama server, keep
  `LLM_PROVIDER=ollama`.
- **No embeddings.** They need a digest, so they are refused.

## The default model

| Model        | Licence    | Digest (first 12) | Ollama  | Checked on |
| ------------ | ---------- | ----------------- | ------- | ---------- |
| `gemma4:e4b` | Apache-2.0 | `dc35e8d9c606`    | 0.40.26 | 2027-01-01 |

It replaced `phi4-mini:3.8b`, which called no tool under Ollama 0.40.26: it wrote the call in its
text. It was chosen among the models compared for the assistant
([the design note](../audits/research/ai-assistant-design.md)), then measured with the code that
answers a question, on invented data, in English and French, on four CPU cores with no graphics card,
under an 8 GB limit:

- On the 44 conversations the code was tuned on, the right tool ran in all of them. On 36 it was not
  tuned on, in 34; one of the two misses comes and goes between runs.
- The answer is one sentence, since the app draws the figures: 90 of 92 answers held to it.
- The figures came after 2 to 6 seconds and the whole answer after 5 to 17, 8 in the middle; a long
  list of transactions took 36. The first question after the model loads, or after another member's,
  took about 12 seconds more.
- No amount that a tool had not returned was shown. Two sentences were withheld: one wrong, one right.
- Six hostile transaction labels were tried in both languages: none reached the model, and none
  showed in an answer. Given to it as they are, for control, it repeated 8 of 12.

The full digest
is in `src/lib/server/ai/qualification/qualified-model.json`, the one place the
default is written; `qualifiedModel.spec.ts` holds every copy of the tag to it.

It needs 9 GB of memory and about 7 GB of disk. To keep another model, name it in `LLM_MODEL`: an
`.env` that already has that line is not changed by an upgrade. The model must call tools. On a
machine with less memory, `qwen3.5:4b` answered in 6 GB, with more mistakes and more waiting.

## Pinning the model by digest

`LLM_MODEL` names a model by tag, and a tag is a pointer that a later pull can
move. `BP_LLM_MODEL_DIGEST` pins the model itself: with it set, the connection
refuses to generate with any model whose digest differs, even under the same
name. It is optional and unset by default.

The value is the full digest, 64 lowercase hexadecimal characters. Any other
value stops the app at start with a message naming the variable. `ollama list`
prints only the first 12 characters, so read the whole digest one of these
ways:

- With the AI overlay, from the directory holding `.env`:

  ```bash
  docker compose exec budgetpilot /nodejs/bin/node -e 'fetch("http://ollama:11434/api/tags").then((r) => r.json()).then((l) => l.models.forEach((m) => console.log(m.digest, m.name)))'
  ```

- With Ollama on the same machine as the app:

  ```bash
  curl -s http://127.0.0.1:11434/api/tags | jq -r '.models[] | "\(.digest) \(.name)"'
  ```

Each prints one line per model, the digest first. Do not take the SHA-256 of the
model's manifest file on the volume instead: Ollama 0.40.26 writes that file
differently from the one it downloaded, so the two no longer match, and the app
would refuse every generation. Write the digest in `.env` as
`BP_LLM_MODEL_DIGEST=<digest>`, then run `docker compose up -d`, because
`docker compose restart` does not read an edited `.env`.

After a pull you meant to make, read the digest again and update the line. Until
you do, every generation is refused as `model_mismatch`, which is the pin doing
its job.

**The pin detects a swap. It does not authenticate the model server.** The
digest is the one the server reports about itself, so a hostile server can
report the pinned value. What it catches is an accidental or unreviewed pull
under the same tag. No model signatures exist upstream to check instead.

## Refusals before a generation

Every generation first asks the model server which model it would use, on
`/api/tags`, within the connect budget (`LLM_CONNECT_TIMEOUT_MS`). Each of these
is refused before the model is asked anything:

| Code                 | When                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `model_unavailable`  | The server does not list `LLM_MODEL`. Names compare as Ollama prints them: `library/` dropped, `:latest` added to a name with no tag. |
| `model_remote`       | The server lists the model as forwarded to another machine, as an Ollama `-cloud` tag is: the prompt would leave for ollama.com.      |
| `model_unidentified` | The list cannot be read: larger than 1 MiB, not JSON, or a digest that is not 64 hexadecimal characters.                              |
| `model_mismatch`     | `BP_LLM_MODEL_DIGEST` is set and the listed digest differs.                                                                           |

With `openai-compatible`, the same codes apply to `/v1/models`, except `model_remote` and
`model_mismatch`. Two more are possible there:

| Code          | When                                                                      |
| ------------- | ------------------------------------------------------------------------- |
| `key_refused` | The server wants a key and got none, or refused `BP_LLM_API_KEY`.         |
| `cold_start`  | The server answers that it is still loading the model, as llama.cpp does. |

On either protocol, a server that refuses the generation itself (HTTP 400 or 422) is
reported as `request_refused`: the model has no tool support, the server was not started
with it, or the question does not fit the model's context.

With Ollama, the list is read again after the answer. If the digest changed while the model
was generating, the answer is refused as `model_mismatch`.

## Halting every model call

An administrator halts and resumes every member's model calls from the admin
page ([Halting AI for everyone](../using/admin.md#halting-ai-for-everyone)),
with no restart. While halted, the connection answers `halted`:

| When the halt lands                                           | What the connection does                                                                     |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Before a call starts                                          | Refuses it before opening any socket. Marked as no work done.                                |
| During the probe or the model list read before the generation | Aborts the request in progress. Marked as no work done.                                      |
| During the generation, or the model list read after it        | Aborts the request in progress and withholds any answer. Counted as work, since it was sent. |

`probeLocalLlm`, the reachability check, answers `halted` too. Nothing calls
it.

- **Stored.** The halt is one row in the `InferenceHalt` table: when it was set
  and by which account. It survives a restart. Deleting that account keeps the
  halt and clears the account.
- **Read on every call.** A read of that row that fails refuses the call, so
  an unreachable database does not lift the halt.
- **Independent of `LLM_ENABLED`.** A call runs only when `LLM_ENABLED=true`
  and no halt is set. `LLM_ENABLED` is read at each call from the environment,
  so changing it needs a restart; the halt does not.
- **Logged.** `budgetpilot.ai.inference_halted` and
  `budgetpilot.ai.inference_resumed`, both at `WARN` and neither a security
  event, so no value of `BP_LOG_LEVEL` or `BP_SECURITY_LOG` drops them
  ([log events](../logging.md#budgetpilotaiinference_halted)). A second halt
  while halted writes nothing; a resume refused for a wrong password writes
  `budgetpilot.authn.reauth_fail` instead.

## How much the connection reads

The connection stops reading an answer at a bound it derives from the caller's
schema, and refuses the answer as `response_unusable` once the server sends
more. Before [#967](https://github.com/NonoHM/budgetpilot/issues/967), a test
server's 64 MiB answer was read to its last byte. The bound allows for the
longest answer the schema admits, for the whitespace the model's grammar lets it
add, and for the server's escaping of every character, so an honest answer is
never cut. With `openai-compatible`, and for a conversation on either protocol, the bound follows the
caller's ceiling in tokens instead, at 128 characters a token: the longest entry of the
vocabulary measured (Qwen3). The model list is bounded at 1 MiB: one entry measured 410 bytes on
Ollama 0.32.5, so about 2500 models fit. The probe that opens each generation (`/api/version`, or `/v1/models`) reads no body.

## A model server on another machine

At start, the app writes a `budgetpilot.config.model_host_remote` warning when
the host in `LLM_BASE_URL` is not on this machine, while `LLM_ENABLED=true`. The
connection follows no redirect from the model server, so no other host receives
anything. A host counts as this machine when it is `localhost`, `127.0.0.1`, `[::1]`,
`host.docker.internal`, or a name without a dot listed in
`LLM_HTTP_PERMITTED_HOSTS`, which is how the AI overlay declares its `ollama`
container. The overlay therefore writes no warning. An address or a dotted name
is reported even when it is listed there.

## The Ollama container

`docker-compose.ai.yml` runs Ollama with the same restrictions as the app
([What the container is allowed to do](../operations.md#what-the-container-is-allowed-to-do)),
plus a fixed user, two bounds and its own networks
([#821](https://github.com/NonoHM/budgetpilot/issues/821)):

| Setting                                   | What it means                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| `user: '65532:65532'`                     | Ollama runs as an unprivileged user, not as root                                             |
| `read_only: true`, `tmpfs: [/tmp]`        | It writes only its model volume and `/tmp`                                                   |
| `cap_drop: [ALL]`                         | No Linux capabilities                                                                        |
| `security_opt: [no-new-privileges:true]`  | Nothing inside can gain more privileges than it started with                                 |
| `mem_limit`, from `BP_OLLAMA_MEM_LIMIT`   | The most memory it may use; default `9g`                                                     |
| `pids_limit`, from `BP_OLLAMA_PIDS_LIMIT` | The most processes and threads it may run; default `512`                                     |
| `networks: [ai, ollama_egress]`           | The app reaches it on `ai`; no other container does. `ollama_egress` lets `ollama pull` work |

The model volume is mounted at `/var/lib/ollama/.ollama`. A short service,
`ollama-volume-owner`, runs before Ollama on each `docker compose up`: it hands
any file not yet owned by that user over to it, then exits. It has no network
and only the two capabilities it needs to change an owner.

**Memory.** Measured on the CPU with the default model, `gemma4:e4b`, and the context the assistant
asks for, 8,192 tokens: Ollama used 7.7 GB at a steady size
over 249 requests, and is stopped under 7 GB. The model server's own memory of earlier conversations
is off (`LLAMA_ARG_CACHE_RAM=0`): with it, the model was stopped seven times in about 110 questions
under 8 GB. The request then fails
with `llama-server process has terminated: signal: killed`. A larger model
needs a larger `BP_OLLAMA_MEM_LIMIT` in `.env`. The measurement on a GPU, where
the weights sit in the card's memory, was not made.

**Processes.** The same answer peaked at 60 processes and threads on a 16-core
host, the only host measured. If a host with many more cores refuses to start a
model, raise `BP_OLLAMA_PIDS_LIMIT`.

**Who can reach it.** Ollama's API has no authentication. No other container
of the stack shares a network with it except the app: a reverse proxy or a
database container added by the other overlays cannot resolve its name or reach
its address. The host itself can reach its address, as it can any container's.
By default Ollama keeps a route to the internet, through `ollama_egress`, so
that `ollama pull` works as before; `OLLAMA_NO_CLOUD=1` stops the calls it
would otherwise make on its own. To take that route away once your models are
pulled, see [Running Ollama without internet access](#running-ollama-without-internet-access).

To change a bound, set it in `.env` and run `docker compose up -d` again with
the same files. Compose does not check either value: `0` removes the memory
bound and `-1` the process bound, and nothing warns about it
([#1026](https://github.com/NonoHM/budgetpilot/issues/1026)).

## Running Ollama without internet access

Once your models are downloaded, `docker-compose.ai.offline.yml` cuts Ollama
off from the internet. The app still reaches it, and models already downloaded
keep answering; only `ollama pull` stops working while the file is in use.

Every command below is a plain `docker compose`, reading your list of Compose
files from the `COMPOSE_FILE` line in `.env`. If you have not written that line
yet, see [your Compose files](../operations.md#your-compose-files). On the
prebuilt image it reads, for example (`docker-compose.yml` comes first on a
source checkout, and a `docker-compose.override.yml`, if you have one, last):

```dotenv
COMPOSE_FILE=docker-compose.prebuilt.yml:docker-compose.ai.yml
```

1. Download the models you need, if you have not already. The default is the
   one `LLM_MODEL` names, `gemma4:e4b` unless you changed it:

   ```bash
   docker compose exec ollama ollama pull gemma4:e4b
   ```

2. On the prebuilt image, download the offline file next to your other Compose
   files (a source checkout already has it):

   ```bash
   curl -fO https://raw.githubusercontent.com/NonoHM/budgetpilot/main/docker-compose.ai.offline.yml
   ```

3. Add `:docker-compose.ai.offline.yml` at the end of the `COMPOSE_FILE` line
   in `.env`, then start the stack again:

   ```bash
   docker compose up -d
   ```

4. Check that Ollama is offline by asking it for a model that does not exist:

   ```bash
   docker compose exec ollama ollama pull budgetpilot-offline-check
   ```

   Offline, the error names a failed lookup:
   `lookup registry.ollama.ai ... server misbehaving`. If it says
   `file does not exist` instead, Ollama reached the internet: check the
   `COMPOSE_FILE` line, then run `docker compose down` and
   `docker compose up -d`, and check again. If the command cannot reach Ollama
   at all, `docker compose ps` shows whether it is running.

To download another model later, remove `:docker-compose.ai.offline.yml` from
the line, run `docker compose up -d`, pull the model, then put the file back,
run `docker compose up -d`, and repeat the check in step 4.

## Checking whether a model reasons

Once a model is pulled, Ollama reports what it can do:

```bash
docker compose exec ollama ollama show gemma4:e4b
```

(This reads your files from the `COMPOSE_FILE` line in `.env`, as above.)

A `thinking` capability means the model reasons, and the connection sends
`think: false` to switch it off. The absence of one means there was nothing to
switch off.

## What this does not promise

- **Nothing about another model.** The measurement above is on invented data.
- **Nothing about a model that ignores `think: false`.** No model measured here
  does. One that did would reason anyway and could overrun the caller's
  ceiling, and its reasoning text would count against the read bound, so its
  answer would likely be refused as `response_unusable`.
- **No host check beyond the allowlist.** `LLM_ALLOWED_HOSTS` and
  `LLM_HTTP_PERMITTED_HOSTS` decide where the connection may go, and the
  connection follows no redirect. They do not authenticate the model server,
  and neither does the digest pin.
- **No format allow-list and no scan of a pulled model.** The connection reads
  the format the server lists (`gguf` on 0.32.5) and refuses none
  ([#1032](https://github.com/NonoHM/budgetpilot/issues/1032)).
- **A halt reaches one server process.** A call already running is aborted in
  the process that received the halt. The app runs as one process, so that is
  every call; a second process would refuse its next call and not abort its
  running one.
- **An abort was measured to stop the generation on Ollama alone.** The
  connection closes its request, and Ollama 0.40.26 then cancels the task in its
  runner (`cancel task` in its log). vLLM and llama.cpp were not measured.
- **No warning for a machine named without a dot, and no agreement asked.** A host listed in
  `LLM_HTTP_PERMITTED_HOSTS` with a single-label name is taken to be a container
  on this machine.

## Related

- [Configuration reference](../configuration-reference.md#ai-connection), for
  every setting of the connection with its accepted values.
- [AISVS map of the AI path](./aisvs-map.md), for what each AISVS requirement
  reads.
