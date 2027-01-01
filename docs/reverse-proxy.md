# Reverse proxy and HTTPS (optional)

BudgetPilot serves plain HTTP. That's fine on `localhost`, and fine on a LAN
you trust with `PUBLIC_INSTANCE=false`. The moment the app is reachable from
anywhere else, you want a certificate in front of it.

This page covers the bundled option: an optional
[Caddy](https://caddyserver.com/) overlay that obtains and renews a Let's
Encrypt certificate on its own. Nothing here is required. If you only ever
open the app on the machine running it, skip this page entirely.

## What needs HTTPS

Every page works over plain HTTP. Browsers keep a few features for HTTPS, and
for `localhost`:

| Without HTTPS, at any address but `localhost`                                       | What to do instead                                   |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [Browser notifications](./using/alerts.md) can't be turned on. The page says so     | Use another way to get alerts, such as email or ntfy |
| [Installing the app](./using/install-app.md) isn't offered, only a bookmark         | Use the bookmark                                     |
| [Bank sync](./bank-sync.md) can't come back from the bank, on `localhost` either    | Import a statement                                   |
| The session cookie crosses your network in clear text, with `PUBLIC_INSTANCE=false` | Keep to a network you trust                          |

## What you need first

- A domain name pointed at the machine, with an `A` (or `AAAA`) record.
  Caddy checks this by asking Let's Encrypt to reach you, so a hosts-file
  entry or a private DNS name will not do.
- Ports 80 and 443 open to the Internet on that machine. Both: 80 is used
  for the certificate challenge and to redirect to HTTPS, 443 serves the
  app.
- Nothing else already listening on those ports.
- Docker Compose 2.24 or newer (`docker compose version`). The overlay uses
  the `!reset` tag to unpublish the app's own port, and older Compose
  versions don't understand it. This is the one page with that requirement;
  everything else works on any Compose v2.

No domain, and you only want to see the proxy working on your own network?
Use `tls internal` instead, described at the end of step 1. It skips Let's
Encrypt entirely, so the first two requirements drop away. The last two still
hold: ports 80 and 443 must be free on the machine, and Compose must be 2.24
or newer.

## Setup

### 1. Write your Caddyfile

```bash
cp Caddyfile.example Caddyfile
```

Open it and replace `budget.example.com` on the first uncommented line with
your domain. That's the only edit needed, and it is not optional: the name on
that line is the one Caddy asks Let's Encrypt to certify. `Caddyfile` is
gitignored, `Caddyfile.example` is the tracked template.

**If you leave `budget.example.com` in place, the stack starts and the site
never loads.** Nobody controls that domain, so validation can't succeed and
Caddy never gets a certificate. The failure is quiet in three separate ways,
which is why it's worth spelling out:

- The container stays up. Nothing crashes and nothing exits.
- The log shows `obtaining certificate` for `budget.example.com`, then
  `could not get certificate from issuer`, retried in the background forever.
- The browser shows no certificate warning, because there is no certificate
  to warn about. The TLS handshake fails outright. Chrome and Firefox say the
  site can't provide a secure connection, and `curl` reports
  `tlsv1 alert internal error`.

#### Testing without a domain

Uncomment the `tls internal` line in the site block. Caddy then issues the
certificate from its own local authority rather than asking Let's Encrypt, so
HTTPS works on a LAN name or an IP address that no public authority could
validate. Put that same name on the site address line, and set `ORIGIN` in
`.env` to the matching `https://` URL.

If you use an IP address rather than a name, also uncomment the `default_sni`
block at the top of the file and write the same address in it. A browser doesn't
send the address it asks for, so without this block the page doesn't load:
Chrome and Firefox say the site can't provide a secure connection.

Every browser warns on the first visit, because nothing trusts that
authority. That's fine while you're testing on your own network. Don't use it
on an instance reachable from the Internet: the only thing left between a
visitor and an impostor is a warning you've taught them to click through.

### 2. Point `.env` at the new URL

```dotenv
ORIGIN=https://budget.example.com
```

`ORIGIN` has to match exactly what you type in the browser, protocol
included, or every form returns a 403.

If your `.env` still carries `PUBLIC_INSTANCE=false` from a LAN setup,
remove that line. Secure cookies are the default, and they're what you want
behind TLS.

### 3. Start the stack with the overlay

Add `docker-compose.proxy.yml` to the `COMPOSE_FILE` line in `.env`, after the
files already there ([your Compose files](operations.md#your-compose-files)):

```dotenv
COMPOSE_FILE=docker-compose.prebuilt.yml:docker-compose.proxy.yml
```

On a source checkout, the line starts with `docker-compose.yml` instead.
A `docker-compose.override.yml`, if you have one, stays last. Then:

```bash
docker compose up -d
```

(`docker compose up -d --build` on a source checkout.)

The overlay also stops publishing the app's own port on the host, so Caddy
becomes the only way in. Reaching the container directly on `APP_PORT` no
longer works, which is the point. It sets `TRUSTED_PROXIES` to the two pinned
ranges of the Compose network (`172.28.5.0/24` and `fd5f:9c1e:7b42:5::/64`),
so the app trusts the real client in `X-Forwarded-For` only when the request
actually came from Caddy, and the per-IP rate limits keep working instead of
counting everyone as one client.

The allowlist and the closed port go together. The app trusts a forwarded
address only from a peer inside `TRUSTED_PROXIES`, which here is only this
stack's own network.
A client reaching the app any other way is on a different peer address, so
its forged `X-Forwarded-For` is ignored and it is rate limited on its own
socket address. Do NOT set `ADDRESS_HEADER`: that made an older setup trust
the header from anyone, and the app now refuses to boot if it is set. If you
must run with the port published, an attacker on the trusted subnet could
still forge the header, so keep the port closed.

The AI overlay stacks on top if you use it, any order. List it in the same line:

```dotenv
COMPOSE_FILE=docker-compose.prebuilt.yml:docker-compose.ai.yml:docker-compose.proxy.yml
```

### 4. Check the app's own port is really closed

```bash
docker compose ps
```

The `budgetpilot` line must show **no** host port: only `3000/tcp`, with no
`0.0.0.0:...->` arrow in front of it. Only `caddy` publishes anything: 80,
443, and 443/udp for HTTP/3. If you see the app publishing a port, stop the
stack: your Compose is older than 2.24 and silently ignored the overlay's
`!reset`. Upgrade Compose and start again.

### 5. Check the certificate

```bash
docker compose logs caddy
```

The first start takes a few seconds while Caddy talks to Let's Encrypt. A
line mentioning `certificate obtained successfully` means you're done. Open
`https://budget.example.com`. With `tls internal` the same line appears, with
`"issuer":"local"` on it, and it arrives immediately because nothing leaves
the machine.

Certificates renew automatically, well before expiry. There's no cron job to
add and nothing to remember.

## What the Caddyfile does

Two things, both worth knowing about.

**It proxies to the app over the internal Compose network**, at
`budgetpilot:3000`. Port 3000 is the container's own port, which never
changes: `APP_PORT` only affects host publishing and is unused here.

**It strips query strings from its access log.** The query string is
where the app's addresses carry what a log must not keep: the one-time `code`
and `state` of the bank sync consent callback, the invitation token, and what
you typed to find your own transactions, such as a search term, a category
name, a date range or a tag. Access logs tend to be world-readable, shipped
to a log collector, or kept far longer than any of that stays valid or
private. So the example removes everything after the `?` from the request
address, keeping the path, and from the `Location` header a redirect sends
back. Caddy's error log is not covered yet: when the app does not answer, it
writes the full address, query string included, and the `Referer` (#900).

It removes the whole query string rather than a list of named parameters,
because a list goes stale: an earlier list missed six parameters the app was
already writing into its own links. Caddy applies one filter per field, so
don't add a second line for either field. Depending on the order, Caddy
either refuses to start or ignores one of the two.

The `Referer` header is deleted as well. The app tells browsers to send the
full address of the current page on every request to the same site, so
without that line a search typed on `/transactions` would come back in the
log on every request that page then makes, even though the address itself is
filtered. If you write your own Caddyfile rather than starting from the
example, keep both.

**It logs the client address as it arrives.** An IP address in a log is
personal data. The example keeps it raw, because you need the real address to
block an abuser, and it carries a commented `ip_mask` block you can switch on
if you don't. Masking to a `/24` hides the last part of the address; it is
pseudonymisation, not anonymisation, because it can still point at one
household on a small provider. To ban an address after repeated failed
sign-ins, see [Ban an address after failed sign-ins](./ban-failed-sign-ins.md);
with the address masked, the ban lands on the network address rather than the
visitor's.

## If it doesn't work

**The caddy container won't start, and Docker complains about mounting a
directory onto a file.** The full message ends with `Are you trying to mount a
directory onto a file (or vice-versa)?` and names the `Caddyfile` path. You
skipped step 1. With no `Caddyfile` in the folder, Docker creates an empty
_directory_ under that name, and the caddy image already ships a file there.
Remove the directory, run the `cp` from step 1, and start again.

**Caddy can't get a certificate**, logging `could not get certificate from
issuer` on repeat. First check you actually replaced `budget.example.com` in
the `Caddyfile`, which is step 1 and the most common cause. After that it's
almost always DNS or ports. Check the domain resolves to this machine from
the outside, not just from your own network, and that ports 80 and 443 reach
it. A firewall or an ISP blocking port 80 is the usual culprit.

**The app loads but every form fails with a 403.** `ORIGIN` doesn't match.
It must be `https://your.domain`, with no trailing slash and no port.

**Login bounces back to the login page.** That's the `Secure` cookie being
rejected, which means the browser isn't actually on HTTPS. Check the address
bar really says `https://`, and that `PUBLIC_INSTANCE=false` is not still
sitting in your `.env`.

## Visitors who share one address

The app limits wrong passwords per account and per address. For the second, the
visitor's own address has to reach the app. When it doesn't, every visitor who
comes the same way arrives under one address: your proxy's.

Passwords and authenticator codes are then limited per account only. Otherwise
one stranger's wrong passwords would stop everyone from signing in. An account
still gets five wrong tries in 15 minutes, but tries spread over many accounts
are no longer held back. The app checks at most two of these passwords at a time,
which leaves room for the visitors whose address does arrive. Registrations, invitation links and recovery codes
still count the shared address, so a stranger can use those up for everyone.

The app tells you once per start, in its log:
`budgetpilot.config.client_address_hidden`. Look for the cause here:

- **The bundled overlay, with IPv6 visitors, on Docker Engine 26 or earlier.**
  By default, those versions don't pass on the address of an IPv6 visitor.
  Update to Docker Engine 27 or later.
- **The bundled overlay with `BP_PROXY_IPV6=false`.** The network then has no
  IPv6, and Docker forwards every IPv6 visitor from its own address. Remove the
  line from `.env` if the host's kernel has IPv6. If it can't, remove the `AAAA`
  record of your domain, so that visitors use IPv4.
- **Rootless Docker.** By default, it doesn't pass on any visitor's address. See
  Docker's own page,
  [Rootless mode: troubleshooting](https://docs.docker.com/engine/security/rootless/troubleshoot/).
- **Your own proxy.** It doesn't send `X-Forwarded-For`, or writes an entry the
  app can't read. See [Using your own proxy instead](#using-your-own-proxy-instead).
- **A visitor on a network you trust.** The app skips every address in
  `TRUSTED_PROXIES`. Trust your proxy's address rather than your whole network.

**Docker can't create the network**, with `Cannot read IPv6 setup for bridge` in
the message. IPv6 is off in the host's kernel. Set `BP_PROXY_IPV6=false` in
`.env` and start again.

## Using your own proxy instead

nginx, Traefik, HAProxy or an existing Caddy all work. There's nothing
special about the app: terminate TLS, forward to the container on port 3000,
and set `ORIGIN` to the public HTTPS URL. Don't use the overlay in that
case, just publish `APP_PORT` as usual and point your proxy at it.

Four things to carry over yourself:

- Pass the browser's `Origin` header through unchanged. If forms answer with a
  403, correct `ORIGIN` rather than rewriting that header: with `ORIGIN` left
  at `http://localhost:3000`, the session cookie isn't marked `Secure` and
  `Strict-Transport-Security` isn't sent.
- Set `TRUSTED_PROXIES` to your proxy's address or CIDR so the per-IP rate
  limits see real client addresses. Find it with `docker network inspect` on
  the network the two share, or use your proxy host's LAN address. Leave
  `ADDRESS_HEADER` and `XFF_DEPTH` unset: the app validates `X-Forwarded-For`
  against `TRUSTED_PROXIES` itself and refuses to boot if `ADDRESS_HEADER` is
  set. Only trust the header once the app is unreachable except through your
  proxy: a client that can reach the app from inside the trusted range can
  still forge the header. Trust an IPv6 proxy by its /64 (`2001:db8:1:2::/64`)
  rather than by its single address: written without a port, some IPv6
  addresses can also be read as a shorter address followed by one, and the
  app then stops at that hop unless both readings are trusted.
- Make your proxy add the visitor's address to `X-Forwarded-For`. Caddy and
  Traefik do this without any setting. In nginx, add
  `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`, and in
  HAProxy, add `option forwardfor`. A proxy that passes the visitor's own
  header through unchanged lets the visitor choose the address the rate
  limits count.

  If your proxy writes the port after the address, it must put IPv6
  addresses in brackets, like `[2001:db8::7]:51234`. When BudgetPilot meets an
  entry it cannot read, it counts the request as coming from your proxy: see
  [Visitors who share one address](#visitors-who-share-one-address).

- Remove the whole query string from the logged request address and from
  the logged `Location` response header, not a list of parameters by name. The bank sync callback's `code` and `state`, the
  invitation token and what users type to find their own transactions all
  travel there, and a list of names misses the next parameter the app adds.
  Delete the `Referer` request header too, or the search term comes back
  through it.
