# API

Read-only access to one member's own data, over HTTP, in JSON. For the steps and
ready-to-paste examples, see [Read your account from a script](../using/api-access.md).

The same description for a machine is in [openapi.json](./openapi.json)
(OpenAPI 3.1). Import it in a client such as Bruno, Insomnia or Postman.

## Request

```http
GET /api/v1/accounts HTTP/1.1
Host: budget.example.com
Authorization: Bearer <your-token>
```

| Rule           | Value                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------- |
| Token          | in the `Authorization` header only. In the address or a cookie: refused                   |
| Methods        | `GET` and `HEAD`. Anything else is refused: `405`, or `403` when it looks like a web form |
| Parameters     | an unknown one, or one given twice: `400`                                                 |
| Whose data     | the member who created the token, and nobody else                                         |
| Other websites | no CORS header is sent, so a page on another site cannot read the answer                  |

## From the token to the answer

1. **Creating.** The page asks for the password again, and a code when two-factor
   is on. The server draws the token at random, saves its SHA-256 with its name,
   scopes and last day, and shows the token once.
2. **Sending.** The script puts the token in the `Authorization` header of each
   request.
3. **Checking the token.** The server checks the shape and the checksum, then
   looks for the SHA-256. Unknown, expired or revoked: `401`.
4. **Checking the request.** In this order: the requests in the last minute
   (`429`), the route (`404`), the method (`405`), the scope (`403`), the requests
   already running (`429`), then the parameters (`400`).
5. **Reading.** Every read is limited to the member the token belongs to. Nothing
   in the request can name another one.
6. **Answering.** Only the fields described in [openapi.json](./openapi.json)
   leave the server. Anything else is removed.

The session cookie of a signed-in browser is never read, so a page on another
site cannot use it to call the API.

## Routes

| Route                  | Scope               | Returns                                                                      |
| ---------------------- | ------------------- | ---------------------------------------------------------------------------- |
| `/api/v1/accounts`     | `accounts:read`     | the accounts transactions belong to, archived ones included                  |
| `/api/v1/categories`   | `transactions:read` | the categories, by name                                                      |
| `/api/v1/transactions` | `transactions:read` | transactions, newest first, one page at a time                               |
| `/api/v1/budgets`      | `budgets:read`      | the budgets of the current month (UTC), with what is carried over and spent  |
| `/api/v1/net-worth`    | `net-worth:read`    | the net worth now in the base currency, and each account with its own amount |

A token is given its scopes when it is created, under **Can read**. They cannot be
changed afterwards: create another token. Every answer holds its content in `data`.

### Parameters of `/api/v1/transactions`

| Parameter   | Value                                                                         |
| ----------- | ----------------------------------------------------------------------------- |
| `from`      | first day, included: `YYYY-MM-DD`, from 1000 to 9999                          |
| `to`        | last day, included                                                            |
| `accountId` | the `id` of one account                                                       |
| `limit`     | how many to return, 1 to 200. Default: 50                                     |
| `cursor`    | the `nextCursor` of the page before, with the same other parameters unchanged |

`nextCursor` is `null` on the last page. A transaction added while you read the
pages never makes another one appear twice or go missing.

### Fields worth knowing

| Field         | Meaning                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| amounts       | decimal numbers as text, such as `"-12.50"`, so no digit is lost. A transaction's is negative for an expense  |
| `category`    | `null` when not categorized                                                                                   |
| `splits`      | the parts of a split transaction. When there are some, count them instead of the transaction's own `category` |
| `transfer`    | one side of a confirmed transfer between two of your own accounts. Leave both sides out of a spending total   |
| `available`   | `limit` plus `carried`                                                                                        |
| `conversion`  | how many amounts in another currency were converted, or left out for lack of a rate                           |
| debt accounts | `balance` is what is owed, as a positive number. The net worth `total` already takes it off                   |

## Refusals

An answer that is not data is `application/problem+json`
([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)):

```json
{ "type": "about:blank", "title": "Bad Request", "status": 400, "detail": "What to change." }
```

| Status | When                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------- |
| `400`  | a parameter is unknown, given twice, or has a value it does not take                                                      |
| `401`  | no token, or one that is unknown, expired or revoked. The answer does not say which                                       |
| `403`  | the token was created without the scope of the route. `detail` names it                                                   |
| `404`  | no such route, or no such account. Another member's account answers the same. Also every route when the API is turned off |
| `405`  | a method other than `GET` or `HEAD`                                                                                       |
| `429`  | too many requests. `Retry-After` gives the seconds to wait                                                                |
| `500`  | the server failed. Its log says why                                                                                       |

A few requests are refused before the API sees them, and answer in plain text: a
body over the size limit (`413`) or with no length (`411`), an address that cannot
be read (`400`), and a method other than `GET` sent like a web form (`403`).

## Limits

| Limit                     | By default                                      | Setting                                          |
| ------------------------- | ----------------------------------------------- | ------------------------------------------------ |
| Requests in a minute      | 60 for one member                               | `BP_API_RATE_LIMIT_PER_MINUTE`                   |
| Requests at the same time | 3 for one member                                | `BP_API_CONCURRENT_REQUESTS`                     |
| Active tokens             | 20 for one member                               | `BP_API_TOKENS_PER_MEMBER`                       |
| Life of a token           | 1 to 365 days, 90 offered first. It always ends | `BP_API_TOKEN_MIN_DAYS`, `BP_API_TOKEN_MAX_DAYS` |
| Name of a token           | 60 characters                                   | none                                             |

The person who runs the instance can change them, or turn the API off with
`BP_API`: see [The API](../configuration.md#the-api).

All the tokens of a member share the first two limits.

## Tokens

| Rule               | Value                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------- |
| Shape              | `bp_pat_`, then 43 characters and a 6-character checksum                                     |
| Randomness         | 256 bits                                                                                     |
| Stored as          | its SHA-256. Nobody can read a token back, the person who runs the instance included         |
| Creating one needs | the current password, plus a code when two-factor is on                                      |
| Revoking one needs | nothing more than being signed in: it only takes access away                                 |
| Revoked with       | a password change, two-factor turned on or off, **Log out other sessions**, an admin's reset |
| Left alone by      | logging out one session, signing out, restoring a backup                                     |
| Last use           | the day is shown on the page. It is saved at most once an hour                               |
| After it ends      | an expired token stays in the list for 30 days, or until you remove it                       |
| In a backup        | never                                                                                        |

The prefix lets a secret scanner recognise a token pasted in public code. The
checksum lets the server refuse one cut while copied without asking the
database.

## What may change

A field or a parameter can be added to `/api/v1` at any time, so ignore a field
you do not know. Removing one, renaming one or changing what it means needs a
new version, `/api/v2`.

## What it does not do

- **Write.** `/api/v1` only reads for now. Writing may come later, as permissions
  to choose when creating a token. A token created today will never gain them.
- **Touch the account's security.** Passwords, two-factor authentication, access
  tokens, administration and bank consents need a signed-in page.
- **Return everything.** Notes, tags, the bank's raw data and account number
  fragments are left out. The [full export](../using/backup-restore.md) has what
  a backup needs.

## What the log keeps

Creating, using and revoking a token are logged, and so is a token that is
refused. The use of one token is written at most once an hour. A request with no
token at all, a wrong parameter and a wrong method are not: they grant nothing
and would fill the log. The token itself is never written. See
[the log reference](../logging.md).
