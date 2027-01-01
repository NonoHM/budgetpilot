# API

One member's own data, over HTTP, in JSON: read it, add to it, change it and delete from it. For the steps and ready-to-paste examples, see
[Use your account from a script](../using/api-access.md).

The same description for a machine is in [openapi.json](./openapi.json)
(OpenAPI 3.1). Import it in a client such as Bruno, Insomnia or Postman.

## Request

```http
GET /api/v1/accounts HTTP/1.1
Host: budget.example.com
Authorization: Bearer <your-token>
```

| Rule           | Value                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Token          | in the `Authorization` header only. In the address or a cookie: refused                                                                                                        |
| Methods        | the ones under [Routes](#routes), and `HEAD` wherever `GET` is. Anything else: `405`, or `403` when it looks like a web form                                                   |
| Body           | JSON in UTF-8, sent as `Content-Type: application/json`, 16 KiB at most. A field that is not listed here is refused. A [receipt](#adding-a-receipt) is sent as the file itself |
| Parameters     | an unknown one, or one given twice: `400`                                                                                                                                      |
| Whose data     | the member who created the token, and nobody else                                                                                                                              |
| Other websites | no CORS header is sent, so a page on another site cannot read the answer                                                                                                       |

## From the token to the answer

1. **Creating.** The page asks for the password again, and a code when two-factor
   is on. The server draws the token at random, saves its SHA-256 with its name,
   scopes and last day, and shows the token once.
2. **Sending.** The script puts the token in the `Authorization` header of each
   request.
3. **Checking the token.** The server checks the shape and the checksum, then
   looks for the SHA-256. Unknown, expired or revoked: `401`. So is the token of a
   member who still has a password to replace, or two-factor authentication to
   set up because the [instance requires it](../configuration.md#require-two-factor-authentication).
4. **Checking the request.** In this order: the requests in the last minute
   (`429`), the route (`404`), the method (`405`), the scope (`403`), the requests
   already running (`429`), then the parameters and the body (`400`).
5. **Reading or changing.** Everything is limited to the member the token belongs
   to. Nothing in the request can name another one.
6. **Changing.** One database transaction holds the whole change: it is made
   entirely or not at all. The token is checked again inside it, so one revoked
   in the meantime changes nothing. The account of the entries made by hand is
   created just before, when the member has none yet.
7. **Answering.** Only the fields described in [openapi.json](./openapi.json)
   leave the server. Anything else is removed.

The session cookie of a signed-in browser is never read, so a page on another
site cannot use it to call the API.

## Routes

| Route                                     | Scope                                  | Returns or does                                                                                        |
| ----------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/token`                       | any                                    | the scopes of the token, and whether the server lets the caller change anything                        |
| `GET /api/v1/accounts`                    | `accounts:read`                        | the accounts transactions belong to, archived ones included                                            |
| `GET /api/v1/categories`                  | `transactions:read`                    | the categories, by name, with the nature set for each                                                  |
| `GET /api/v1/tags`                        | `transactions:read`                    | the tags, newest first, one page at a time                                                             |
| `GET /api/v1/transactions`                | `transactions:read`                    | transactions, newest first, one page at a time                                                         |
| `GET /api/v1/budgets`                     | `budgets:read`                         | the budgets of the current month (UTC), with what is carried over and spent                            |
| `GET /api/v1/net-worth`                   | `net-worth:read`                       | the net worth now in the base currency, and each account with its own amount                           |
| `GET /api/v1/net-worth/history`           | `net-worth-history:read`               | the net worth each time it changed, newest first, one page at a time                                   |
| `GET /api/v1/goals`                       | `goals:read`                           | the savings goals and their progress, newest first, one page at a time                                 |
| `GET /api/v1/rules`                       | `rules:read`                           | the categorization rules, newest first, one page at a time. When several match, the oldest applies     |
| `GET /api/v1/notes`                       | `notes:read`                           | the transactions with a note, or with one on a part, newest first, one page at a time                  |
| `GET /api/v1/recurring`                   | `recurring:read`                       | the recurring payments of a month, found by the app or planned by hand, last first, one page at a time |
| `GET /api/v1/recurring/schedules`         | `recurring:read`                       | the planned payments added by hand, newest first, one page at a time                                   |
| `GET /api/v1/alerts`                      | `alerts:read`                          | the alerts of now, the most pressing first                                                             |
| `GET /api/v1/alerts/settings`             | `alerts:read`                          | which alerts are on, and from which amount                                                             |
| `GET /api/v1/exchange-rates`              | `exchange-rates:read`                  | the exchange rates you entered, the last added first, one page at a time                               |
| `GET /api/v1/reports`                     | `reports:read`                         | what came in and went out over a period, in all and by category                                        |
| `GET /api/v1/reports/monthly`             | `reports:read`                         | what came in and went out each month: the last 12 and this one                                         |
| `GET /api/v1/reports/forecast`            | `reports:read`                         | the balance day by day: the last 90 days, then the 90 to come                                          |
| `GET /api/v1/imports`                     | `imports:read`                         | the imports, from a file or a bank connection, newest first, one page at a time                        |
| `GET /api/v1/bank-connections`            | `bank-connections:read`                | the bank connections, their state and last sync, newest first, one page at a time                      |
| `GET /api/v1/statement-balances`          | `statement-balances:read`              | the last statement balance recorded for each account, one page at a time                               |
| `GET /api/v1/receipts`                    | `receipts:read`                        | the receipts linked to a transaction, without their files, newest first, one page at a time            |
| `GET /api/v1/receipts/{id}/file`          | `receipts:read`                        | the file of a receipt, as a download                                                                   |
| `POST /api/v1/accounts`                   | `accounts:write`                       | adds an account                                                                                        |
| `PATCH /api/v1/accounts/{id}`             | `accounts:write`                       | changes its name, whether it is archived, or the net worth account it feeds                            |
| `POST /api/v1/transactions`               | `transactions:write`                   | adds a transaction                                                                                     |
| `PATCH /api/v1/transactions/{id}`         | `transactions:write`                   | changes its category, tags or note                                                                     |
| `POST /api/v1/categories`                 | `categories:write`                     | adds a category                                                                                        |
| `PATCH /api/v1/categories/{id}`           | `categories:write`                     | changes its name or its nature, and says how much follows                                              |
| `POST /api/v1/tags`                       | `tags:write`                           | adds a tag                                                                                             |
| `PATCH /api/v1/tags/{id}`                 | `tags:write`                           | changes its name or its color                                                                          |
| `POST /api/v1/budgets`                    | `budgets:write`                        | adds a budget to a category that has none                                                              |
| `PATCH /api/v1/budgets/{id}`              | `budgets:write`                        | changes its limit, or whether what is left is carried over                                             |
| `POST /api/v1/net-worth/accounts`         | `net-worth:write`                      | adds an asset or a debt                                                                                |
| `PATCH /api/v1/net-worth/accounts/{id}`   | `net-worth:write`                      | changes its name or its balance                                                                        |
| `POST /api/v1/goals`                      | `goals:write`                          | adds a savings goal                                                                                    |
| `PATCH /api/v1/goals/{id}`                | `goals:write`                          | changes its name, target, date, what is saved or the account it follows                                |
| `POST /api/v1/rules`                      | `rules:write`                          | adds a categorization rule                                                                             |
| `PATCH /api/v1/rules/{id}`                | `rules:write`                          | changes it, or turns it on or off                                                                      |
| `POST /api/v1/rules/apply`                | `rules:write` and `transactions:write` | files past transactions by the rules                                                                   |
| `PATCH /api/v1/recurring/{id}`            | `recurring:write`                      | marks a payment as paid, or ignores it                                                                 |
| `POST /api/v1/recurring/schedules`        | `recurring:write`                      | adds a planned payment                                                                                 |
| `PATCH /api/v1/recurring/schedules/{id}`  | `recurring:write`                      | changes it                                                                                             |
| `PATCH /api/v1/alerts/settings`           | `alerts:write`                         | changes which alerts are on, and from which amount                                                     |
| `POST /api/v1/exchange-rates`             | `exchange-rates:write`                 | adds an exchange rate                                                                                  |
| `PATCH /api/v1/exchange-rates/{id}`       | `exchange-rates:write`                 | changes it                                                                                             |
| `PATCH /api/v1/transactions/{id}/details` | `transaction-details:write`            | splits a transaction, sets its nature, links or unlinks a transfer                                     |
| `POST /api/v1/transactions/{id}/receipts` | `receipts:write`                       | attaches a receipt to a transaction                                                                    |
| `PATCH /api/v1/statement-balances/{id}`   | `statement-balances:write`             | records what a statement says an account holds                                                         |
| `DELETE /api/v1/transactions/{id}`        | `transactions:delete`                  | [deletes](#deleting) a transaction                                                                     |
| `DELETE /api/v1/receipts/{id}`            | `receipts:delete`                      | [deletes](#deleting) a receipt                                                                         |
| `DELETE /api/v1/categories/{id}`          | `categories:delete`                    | [deletes](#deleting) a category                                                                        |
| `DELETE /api/v1/tags/{id}`                | `tags:delete`                          | [deletes](#deleting) a tag                                                                             |
| `DELETE /api/v1/budgets/{id}`             | `budgets:delete`                       | [deletes](#deleting) a budget                                                                          |
| `DELETE /api/v1/net-worth/accounts/{id}`  | `net-worth:delete`                     | [deletes](#deleting) an asset or a debt                                                                |
| `DELETE /api/v1/goals/{id}`               | `goals:delete`                         | [deletes](#deleting) a savings goal                                                                    |
| `DELETE /api/v1/rules/{id}`               | `rules:delete`                         | [deletes](#deleting) a categorization rule                                                             |
| `DELETE /api/v1/recurring/schedules/{id}` | `recurring:delete`                     | [deletes](#deleting) a planned payment                                                                 |
| `DELETE /api/v1/exchange-rates/{id}`      | `exchange-rates:delete`                | [deletes](#deleting) an exchange rate                                                                  |

A token is given its scopes when it is created, under **Permissions**: **Read** gives the
`:read` scope of a line, **Change** its `:write` scope, and the last choice of a line its `:delete` scope
too. **Delete without waiting** gives `deletions:force`. They cannot be changed afterwards: create another token. Every answer holds its content
in `data`, except the file of a receipt, which is the file itself.

### Parameters of a list

Every route that answers one page at a time takes `limit` and `cursor`.
`/api/v1/transactions`, `/api/v1/notes` and `/api/v1/net-worth/history` also take
`from` and `to`. `/api/v1/reports` takes both, or neither for this month.

| Parameter   | Value                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------- |
| `from`      | first day, included: `YYYY-MM-DD`, from 1000 to 9999                                          |
| `to`        | last day, included                                                                            |
| `accountId` | only on `/api/v1/transactions`: the `id` of one account                                       |
| `limit`     | how many to return, 1 to 200. Default: 50                                                     |
| `month`     | only on `/api/v1/recurring`: `YYYY-MM`, not older than 12 months. Default: this month, in UTC |
| `cursor`    | the `nextCursor` of the page before, with the same other parameters unchanged                 |

`nextCursor` is `null` on the last page. A transaction added while you read the
pages never makes another one appear twice or go missing.

### Fields worth knowing

| Field                       | Meaning                                                                                                                                                                                                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| amounts                     | decimal numbers as text, such as `"-12.50"`, so no digit is lost. A transaction's is negative for an expense                                                                                                                                                         |
| `category`                  | `null` when not categorized                                                                                                                                                                                                                                          |
| `tags`                      | their names                                                                                                                                                                                                                                                          |
| `splits`                    | the parts of a split transaction. When there are some, count them instead of the transaction's own `category`                                                                                                                                                        |
| `nature`                    | what a transaction counts as in the totals: `income`, `spending`, `transfer`, `investment`, `refund`, `fee` or `uncategorized`. On a category, `null` when none is set                                                                                               |
| `transfer`                  | one side of a confirmed transfer between two of your own accounts. Leave both sides out of a spending total                                                                                                                                                          |
| `transferPairId`            | the `id` of the other side of that transfer                                                                                                                                                                                                                          |
| `available`                 | on a budget, `limit` plus `carried`                                                                                                                                                                                                                                  |
| `conversion`                | how many amounts in another currency were converted, or left out for lack of a rate                                                                                                                                                                                  |
| `at`                        | the moment of a point of the curve, in UTC, as `from` and `to` are there. With a balance in another currency, the newest point is the moment of the request, at today's rate                                                                                         |
| `leftOut`                   | on the curve, the accounts missing from at least one point for lack of a rate, whatever the page                                                                                                                                                                     |
| `current`                   | what is saved for a goal. It is the balance of the net worth account in `netWorthAccountId` when the goal follows one                                                                                                                                                |
| `frozen`                    | the account a goal followed was removed, or became one a goal cannot follow, such as a `debt`: `current` is its last balance before                                                                                                                                  |
| `match`                     | the text a rule looks for in the label, or a regular expression when `regex` is `true`                                                                                                                                                                               |
| `paused`                    | a rule that does not run even when `enabled`, because its category is gone or one of its conditions is unknown                                                                                                                                                       |
| `note`                      | as you wrote it on a transaction added by hand or by the API. On the others it is the bank's text, with account and card numbers shortened. `ownNote` is always what you wrote                                                                                       |
| `id` of a recurring payment | names it to mark it as paid or ignored. It can change from one day to the next                                                                                                                                                                                       |
| `status`                    | for a recurring payment: `upcoming`, `overdue`, `settled` once paid, or `ignored`                                                                                                                                                                                    |
| `confidence`                | how sure the app is that a payment recurs: `confirmed`, `likely` or `uncertain`. `toPay` and `toReceive` leave out the `uncertain` ones                                                                                                                              |
| `kind`                      | what an alert is about: `consent` (a bank connection to renew), `balance`, `budget`, `charge` (a large expense of the last 30 days, 20 at most) or `digest` (the last whole week). Each kind has its own fields                                                      |
| `seen`                      | whether the alert was seen in the app. Reading it through the API does not mark it as seen                                                                                                                                                                           |
| `rate`                      | how much of `currency` one euro buys. The rates of the European Central Bank, which the app fetches, are not in the list                                                                                                                                             |
| `balance`                   | in a report, `income` less `expense`. In the forecast, the balance of your checking accounts today, less or plus all your transactions for the days before. Without such an account, or without a rate for any of them, it is zero today, and `fromBalance` is false |
| `projected`                 | whether a day of the forecast is still to come. Its balance comes from your recurring payments and your usual spending                                                                                                                                               |
| `transactions`              | on an import, how many of its rows are in the app now. It goes down when you delete some                                                                                                                                                                             |
| `invalid`                   | on an import, the rows of a file left out because they could not be read, are zero or are in another currency. Always `0` for a bank connection                                                                                                                      |
| `from`, `to`                | on an import, the first and last day of the rows it read. For a bank connection, the days asked of the bank, which can answer for fewer                                                                                                                              |
| `name`                      | on an import, the name of the file, with a number of 8 digits or more shortened, unless it reads as a date: banks often put the account number there. For a bank connection, the name of the bank                                                                    |
| `state`                     | of a bank connection: `active`, `soon` when it is to renew within 7 days, as in the alerts, or `ended`. It is renewed in the app                                                                                                                                     |
| `lastSyncAt`                | the last time the app asked the bank, whether it worked or not. `lastSyncOk` says whether the last finished one worked, and is `null` when that is not known: before the first, or just after a renewal or a restored backup                                         |
| `difference`                | what the statement says less the starting balance and the transactions up to that day. The app records a statement only when they agree, so anything else than zero means transactions were added, changed or deleted since. `null` when they cannot be added up     |
| `mediaType`                 | of a receipt: `application/pdf`, or the type of a picture. A file is only ever answered as a download                                                                                                                                                                |
| `available` on a receipt    | `false` when you restored a backup and have not given back its file yet. The download then answers `404`                                                                                                                                                             |
| debt accounts               | `balance` is what is owed, as a positive number. The net worth `total` already takes it off. For a loan tracked in the app, it is what is left after the payments due up to today, so it changes on each due date without a new balance                              |

## Adding a transaction

`POST /api/v1/transactions` adds one, as **Add a transaction** does in the app: it
lands in the account of the entries made by hand, in the currency of that account.

| Field      | Value                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------- |
| `date`     | `YYYY-MM-DD`, one year ahead at most                                                              |
| `label`    | 1 to 120 characters                                                                               |
| `amount`   | a decimal number as text: `"-4.20"` for an expense, `"1200"` for an income. Not zero              |
| `category` | optional. The name of a category that exists, upper or lower case. One that does not exist: `400` |
| `tags`     | optional. Up to 10 names. One that does not exist is created                                      |
| `note`     | optional. Up to 500 characters                                                                    |

The answer is `201`, with the `id` of the transaction: `{ "data": { "id": "…" } }`.
`Idempotency-Key` is required: see [Sending again without adding twice](#sending-again-without-adding-twice).

## Changing a transaction

`PATCH /api/v1/transactions/{id}` changes the fields you name and keeps the
others. Sent twice, it gives the same result.

| Field      | Value                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `category` | the name of a category that exists. `null` goes back to the one it came with. A split transaction: `409`                                                |
| `tags`     | the names of all its tags. They replace the ones it has, so `[]` removes them all                                                                       |
| `note`     | the text, or `null` to remove it. Only on one added by hand or by the API, `409` otherwise. On the others, write it in the app: `ownNote` gives it back |

When one field is refused, none is changed. Of two changes at once, the last one
stays.

## Splitting a transaction, its nature and its transfer

`PATCH /api/v1/transactions/{id}/details` changes the fields you name and keeps the others.
Sent twice, it gives the same result. When one field is refused, none is changed.

| Field               | Value                                                                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `splits`            | every part, 2 to 20 of them, replacing the ones it has with their notes. `[]` undoes the split                                                           |
| `splits[].category` | the name of a category that exists                                                                                                                       |
| `splits[].amount`   | as text, with the sign `GET` gives the amount of the transaction: `"-10.00"` for an expense. Not zero. The parts add up to that amount exactly, or `400` |
| `splits[].note`     | optional. Up to 80 characters                                                                                                                            |
| `nature`            | `income`, `spending`, `transfer`, `investment`, `refund`, `fee` or `uncategorized`. `null` goes back to the one of its category                          |
| `transferPairId`    | the `id` of the other side of a transfer, or `null` to unlink both sides                                                                                 |

The two sides of a transfer are in two accounts, one going out and the other coming in, with the
same amount when the currency is the same. Two transactions that do not match answer `409`, and so
does a side that is split, linked to another transaction, or the adjustment of a statement. An `id`
that names no other transaction answers `400`. Splitting one side unlinks both.

A transaction that a statement covers takes these changes, as in the app: none of them moves a
balance.

## Adding a receipt

`POST /api/v1/transactions/{id}/receipts` attaches a file to a transaction. The body is the file
itself, not JSON and not a form.

| Header            | Value                                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Type`    | required. `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `application/pdf`, or `application/octet-stream` for any of them |
| `File-Name`       | optional. The name to show, percent-encoded in UTF-8: `caf%C3%A9.pdf`                                                             |
| `Idempotency-Key` | required: see [Sending again without adding twice](#sending-again-without-adding-twice)                                           |

The answer is `201`, with the `id` of the receipt. The checks are the ones of the app: the format is
read from the file, the data hidden in a picture is removed, and the same limits apply. A file that is no
receipt answers `415`, a damaged one `400`, one that is too large `413`, and a transaction or an
account with no room left `409`. So does a file that the transaction has already. Once the receipts of the
member, however they were added, fill half of their room, a token adds no more: the rest is for the app. They are stored one at a time.

## Recording a statement balance

`PATCH /api/v1/statement-balances/{id}` records what a statement says an account holds. The `id`
is the one of the account.

| Field     | Value                                                                                                |
| --------- | ---------------------------------------------------------------------------------------------------- |
| `date`    | the last day of the statement, `YYYY-MM-DD`. Not in the future, and not before the last one recorded |
| `balance` | as text, in the currency of the account: `"1500.00"`                                                 |

```json
{ "data": { "id": "…", "compared": true } }
```

`compared` is `false` for the first statement of an account: it sets the starting balance, with
nothing to compare. From the second one, the transactions have to add up to `balance`. When they do not,
the answer is `409`, nothing is recorded, and the difference is shown only in the app, where the gap
can be closed.

## Adding a category

`POST /api/v1/categories` adds one. `Idempotency-Key` is required. The answer is `201`,
with its `id`.

| Field    | Value                                                                                                                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`   | 1 to 80 characters, several spaces counting as one. One that another category has, whatever the case and the accents: `409`. The name of what is not categorized, in any language of the app: `400` |
| `nature` | optional. `spending`, `income`, `investment`, `transfer`, `refund`, `fee` or `uncategorized`. With `<` or `>` in the name: `400`                                                                    |

## Changing a category

`PATCH /api/v1/categories/{id}` changes the fields you name and keeps the others. Sent
twice, it gives the same result.

| Field    | Value                                                       |
| -------- | ----------------------------------------------------------- |
| `name`   | as above. Its transactions, rules, budget and nature follow |
| `nature` | as above, or `null` for none                                |

The answer says how much is filed under the category once changed. A rename moves all of
it. A new nature is that of its transactions, except those with one of their own:

```json
{
	"data": {
		"id": "…",
		"affected": { "transactions": 42, "splits": 3, "rules": 1, "budgets": 1 }
	}
}
```

`splits` counts parts of transactions. A token that only holds `categories:write` learns
these four numbers, and nothing else about what they count.

## Adding a tag

`POST /api/v1/tags` adds one, before any transaction has it. `Idempotency-Key` is
required. The answer is `201`, with its `id`.

| Field   | Value                                                                                   |
| ------- | --------------------------------------------------------------------------------------- |
| `name`  | 1 to 60 characters. One that another tag has, whatever the case and the accents: `409`  |
| `color` | optional. One of the colors `GET /api/v1/tags` gives. Default: one chosen from the name |

As in the app, taking a tag off its last transaction deletes it, unless a rule adds it. One
that was never used stays.

## Changing a tag

`PATCH /api/v1/tags/{id}` changes the `name` or the `color`, as above, and keeps the other.
Sent twice, it gives the same result.

## Adding an account

`POST /api/v1/accounts` adds one, as **New account** does while importing.
`Idempotency-Key` is required. The answer is `201`, with its `id`.

| Field      | Value                                                                                |
| ---------- | ------------------------------------------------------------------------------------ |
| `name`     | 1 to 120 characters. One that another account has, archived or not: `409`            |
| `currency` | optional. An ISO 4217 code in capitals. Default: the base currency. It never changes |

## Changing an account

`PATCH /api/v1/accounts/{id}` changes the fields you name and keeps the others. Sent
twice, it gives the same result.

| Field               | Value                                                                                                                                                                                                                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`              | as above                                                                                                                                                                                                                                                                                                        |
| `archived`          | `true` to stop offering it for an import, `false` to bring it back. Its transactions stay                                                                                                                                                                                                                       |
| `netWorthAccountId` | the `id` of the net worth account it feeds, or `null` for none. One that does not exist, or one of type `real_estate` or `other`: `400`. One that another bank connection account feeds already: `409`. A loan that a bank connection account feeds has no more payments worked out: the bank gives the balance |

The account of the transactions added by hand keeps its name and cannot be archived: `409`.
Neither the app nor the API deletes one, except when a backup is restored.

## Adding a budget

`POST /api/v1/budgets` adds one to a category, as **New budget** does in the app.
`Idempotency-Key` is required. The answer is `201`, with its `id`.

| Field      | Value                                                                                                                                                    |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `category` | the name of a category that exists, upper or lower case. One that has a budget already: `409`. One of more than 80 characters, or with `<` or `>`: `400` |
| `limit`    | for one month, in the base currency, a decimal number as text: `"250.00"`. Not zero                                                                      |
| `carry`    | optional. `true` to carry over to the next month what is left, `false` by default                                                                        |

## Changing a budget

`PATCH /api/v1/budgets/{id}` changes the fields you name and keeps the others. Sent
twice, it gives the same result.

| Field   | Value                                                                              |
| ------- | ---------------------------------------------------------------------------------- |
| `limit` | as above. Another limit starts the carry-over again from this month, as in the app |
| `carry` | `true` or `false`                                                                  |

A budget listed in `otherCurrencyBudgets` takes a new `limit`, in the base currency,
and joins the others. Sending `carry` alone answers `409`. The category of a budget
is changed in the app.

## Adding an asset or a debt

`POST /api/v1/net-worth/accounts` adds an account to the net worth.
`Idempotency-Key` is required. The answer is `201`, with its `id`.

| Field      | Value                                                                                   |
| ---------- | --------------------------------------------------------------------------------------- |
| `name`     | 1 to 120 characters. One that another net worth account has: `409`                      |
| `type`     | `checking`, `savings`, `investment`, `real_estate`, `other` or `debt`                   |
| `balance`  | a decimal number as text: `"1500.00"`. For a `debt`, what is owed, as a positive number |
| `currency` | optional. An ISO 4217 code in capitals. Default: the base currency                      |
| `date`     | optional. The past day the balance is for, `YYYY-MM-DD`. Default: now                   |

## Changing an asset or a debt

`PATCH /api/v1/net-worth/accounts/{id}` changes the fields you name and keeps the
others.

| Field     | Value                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| `name`    | as above                                                                                                           |
| `balance` | the balance now, in the currency of the account. The one before stays on the curve                                 |
| `date`    | with `balance` only. The past day it is for, so a script can fill in the curve. Today is refused: leave `date` out |

The net worth shows the balance of the latest day, whatever order you send them in.
The balance of an investment account that holds positions comes from them: only a `date`
before its newest balance is accepted, and anything else is a `409`.
For a loan tracked in the app, a new balance goes on with the same payment and rate.
A balance sent twice for the same day counts once. A balance sent with no `date` is
the one at the moment it arrives, so a late second sending replaces a newer one.

An account linked to a bank connection takes no change, `409`: the bank updates it.
Its type is changed in the app.

## Adding a savings goal

`POST /api/v1/goals` adds one, in the base currency, as **New goal** does in the app.
`Idempotency-Key` is required. The answer is `201`, with its `id`.

| Field               | Value                                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`              | 1 to 120 characters                                                                                                                                                                               |
| `target`            | a decimal number as text: `"900.00"`. Not zero                                                                                                                                                    |
| `current`           | optional. What is saved so far, `"0"` by default                                                                                                                                                  |
| `netWorthAccountId` | optional, instead of `current`. The `id` of a net worth account to follow, of type `checking`, `savings` or `investment` and in the base currency: its balance is what is saved. Any other: `400` |
| `targetDate`        | optional. `YYYY-MM-DD`                                                                                                                                                                            |

## Changing a savings goal

`PATCH /api/v1/goals/{id}` changes the fields you name and keeps the others. Sent
twice, it gives the same result. The amounts are in the currency of the goal.

`null` removes `targetDate`. `"netWorthAccountId": null` stops following the account: the
goal keeps its last balance, or takes the `current` sent with it. `current` alone, on a goal
that follows an account: `409`.

## Adding a rule

`POST /api/v1/rules` adds a categorization rule, with the checks of the **Rules** page.
It files the transactions to come. The past ones wait until it is [applied](#applying-the-rules).
`Idempotency-Key` is required. The answer is `201`, with its `id`.

| Field                    | Value                                                                                                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`, `match`          | 1 to 80 characters, with no `<` or `>`. `match` is the text to look for in the label                                                                                          |
| `category`               | the name of a category that exists, upper or lower case                                                                                                                       |
| `regex`                  | optional. `true` when `match` is a regular expression, in the [RE2 syntax](https://github.com/google/re2/wiki/Syntax). One that is not valid, or too costly to run: `400`     |
| `type`                   | optional. `income` or `expense`. Default: both                                                                                                                                |
| `accountId`              | optional. Only for this account                                                                                                                                               |
| `minAmount`, `maxAmount` | optional. Without a sign, both included, in the currency of the account, else the base currency. A rule that has amounts and no account keeps the `currency` that `GET` shows |
| `nature`                 | optional. The nature it gives                                                                                                                                                 |
| `tags`                   | optional. Up to 10 names it adds. One that does not exist is created                                                                                                          |
| `enabled`                | optional. `true` by default                                                                                                                                                   |

The regular expressions of a member are bounded together too: a new one past that is `409`,
and simpler ones leave more room.

## Changing a rule

`PATCH /api/v1/rules/{id}` changes the fields you name and keeps the others. Sent twice, it
gives the same result. `null` removes `type`, `accountId`, `minAmount`, `maxAmount` or
`nature`. `tags` replaces the ones it adds, and one that nothing uses any more is deleted, as
in the app. A bound kept from another currency: `409`, send it again.

What the rule already filed stays filed as it was. [Applying it](#applying-the-rules) moves those
transactions to a new category, and leaves their nature and tags as they are.

## Applying the rules

`POST /api/v1/rules/apply` files past transactions, as the buttons of the **Rules** page do.
It needs **two** scopes, `rules:write` and `transactions:write`, and an `Idempotency-Key`.

| Body                | What it files                                                      |
| ------------------- | ------------------------------------------------------------------ |
| `{}`                | by every rule, the transactions no rule and no one filed yet       |
| `{ "ruleId": "…" }` | by this rule, those it wins, the ones a rule filed before included |

A transaction filed by hand or split is left alone. So is one that no rule filed
yet and that was given a nature by hand, when the rule gives one too. One that a checked statement
covers is filed like any other: its category, nature and tags change, never its amount or its date.

```json
{ "data": { "changed": 42, "repeated": false } }
```

The count is given to a token that reads nothing else, as for a category. The same key again files
nothing more and answers `"changed": 0, "repeated": true`. One run at a time: `429`. A rule
added or changed during the run, or a matching that takes too long: `409`, and nothing is
filed. Either way, the run counts as a change of the day.

## Marking a recurring payment

`PATCH /api/v1/recurring/{id}` takes the `id` that `GET /api/v1/recurring` gives.

| Field    | Value                                                                           |
| -------- | ------------------------------------------------------------------------------- |
| `status` | `paid` when the app has not seen the payment, or `ignored` to skip it this time |

Only one that is `upcoming` or `overdue` changes, and one that has this status already answers
`200`. Any other answers `409`, and so does a
planned payment that no transaction ever settled. No transaction is added. The `id` can change
from one day to the next, so read the list just before. Only the app can put
back a payment marked as paid or ignored.

## Adding a planned payment

`POST /api/v1/recurring/schedules` adds one. `Idempotency-Key` is required. The answer is
`201`, with its `id`.

| Field       | Value                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `name`      | 1 to 120 characters, with no `<` or `>`. A word of the label the bank gives it links it to its payments |
| `type`      | `income` or `expense`                                                                                   |
| `amount`    | in the base currency, without a sign: `"700.00"`                                                        |
| `cadence`   | `weekly`, `monthly`, `quarterly` or `yearly`                                                            |
| `firstDate` | `YYYY-MM-DD`                                                                                            |

One that is the same in every field as another: `409`.

## Changing a planned payment

`PATCH /api/v1/recurring/schedules/{id}` changes the fields you name and keeps the others.
Sent twice, it gives the same result. A new `amount` is in the base currency. New dates count from
today: an overdue payment of the dates before is no longer shown.

## Choosing the alerts

`PATCH /api/v1/alerts/settings` changes the fields you name and keeps the others. The
answer holds no data.

| Field                                          | Value                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `consentExpiry`, `weeklyDigest`, `budgetLimit` | `true` or `false`                                                                                 |
| `largeCharge`, `lowBalance`                    | the amount, or `null` for off                                                                     |
| `unusualSpending`                              | `{"percent": 30, "from": "20.00"}`, both named, or `null` for off. `percent` is 20, 30, 50 or 100 |
| `currency`                                     | required with an amount: the currency `GET` shows. Another one: `409`                             |

Where alerts are sent, a phone or a browser, is chosen in the app only.

## Adding an exchange rate

`POST /api/v1/exchange-rates` adds one. It is used from its day until the European
Central Bank has a rate from a later day.
`Idempotency-Key` is required. The answer is `201`, with its `id`.

| Field      | Value                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------- |
| `currency` | an ISO 4217 code in use, not `EUR`                                                                  |
| `from`     | the day it applies from, `YYYY-MM-DD`, today (UTC) at the latest. A day that has one already: `409` |
| `rate`     | how much of `currency` one euro buys: `"1.0832"`                                                    |

`PATCH /api/v1/exchange-rates/{id}` changes the `rate`.

## Deleting

A `DELETE` deletes nothing at once. The server notes it and answers `202` with the first day the deletion
can happen, 7 days later unless the instance says otherwise:

```json
{
	"data": {
		"id": "cmb1x0v3k0002",
		"deleted": false,
		"deletesOn": "2027-01-06",
		"affected": { "transactions": 42, "rules": 1, "budgets": 1 }
	}
}
```

- **Until then nothing changes**, and the member can keep it. An alert says that a token asked,
  and **Settings** > **API access** lists what waits.
- **10,000 can wait at once** for one member. Past that, one more answers `409` until some have gone or were
  kept. It counts in no limit.
- **The member has a day at least to keep it**, from the first time they open the app after the request. Past
  `deletesOn`, the deletion still waits for that.
- **It happens within an hour or two** once both are true. The app notes a visit once an hour at most, so one
  just after the request may not count. What has become impossible to delete meanwhile is
  kept, and the request dropped. What changed meanwhile goes as it is.
- **Sent again**, by any token of the member, it gives the same day and counts once.
- **Revoking the token that asked first cancels the deletion**, and so does everything that ends all tokens,
  such as a password change. The end of the token's life does not. A token that ended more than 30 days ago
  is removed, with what it asked for, when its member creates another.

Send `Content-Type: application/json`, although there is no body. Without it, the request looks like a web
form and answers `403` in plain text.

`affected` counts what else changes, as it is when you ask:

| Deleting           | Goes with it                                        | Stays, without it                                                                               |
| ------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| a transaction      | `splits`, its parts, and `receipts`, files included | the other side of a transfer                                                                    |
| a category         | `budgets`, and the nature set for it                | `transactions`, back in the category they came with or in none, and `rules`, stopped            |
| a tag              |                                                     | `transactions` and `rules`                                                                      |
| an asset or a debt |                                                     | `accounts` that fed it, `goals` that followed it, at its last amount, and the past of the curve |
| a rule             | the tags that nothing else has, not counted         | what it filed                                                                                   |
| anything else      |                                                     |                                                                                                 |

Two things answer `409`, whatever the token:

- a transaction that a checked statement covers;
- a category that a split transaction uses. Change its parts first.

**Since 1.8, a token with `transactions:delete` also deletes what a bank or a file brought**, tokens made
before included. Review the ones that hold it.

Such a transaction does not come back with the next sync or import. While the bank or the file still gives
it, the member can [bring it back](./imports.md#a-transaction-you-deleted), without its note, parts or
receipts.

### Skipping the wait

`DELETE /api/v1/tags/{id}?force=true` deletes at once and answers `200` with `"deleted": true`. **There is no
way back.** The token needs `deletions:force` beside the `:delete` scope, and each request has to ask for it:
without `force`, the same token waits like any other. The two refusals and the daily limit still apply. The
10,000 that can wait do not count here.

## Sending again without adding twice

Every `POST` needs an `Idempotency-Key` header: a value of your choice, new for each
thing you add, 1 to 255 unaccented letters, digits and signs, with no space, quote or backslash. When an answer
never came back, send the same request with the same key:

| Sent again with                                 | Answer                                                                                              |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| the same key and the same fields                | the first answer, `201`, and nothing more is added. For [the rules](#applying-the-rules), see there |
| the same key and other fields, or another route | `422`                                                                                               |
| the same key, after what it added was deleted   | `409`, for at least 30 days after it was added                                                      |

A key is remembered as long as what it added, and at least 30 days after adding it. It belongs to
the member, so it works from another of their tokens. Restoring a backup
replaces everything, so the keys sent before it answer `409` as well.

The header follows an Internet-Draft of the IETF, not a published standard:
[The Idempotency-Key HTTP Header Field](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/).

## Refusals

An answer that is not data is `application/problem+json`
([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)):

```json
{ "type": "about:blank", "title": "Bad Request", "status": 400, "detail": "What to change." }
```

| Status | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | a parameter or a field is unknown, missing, or has a value it does not take. Also a parameter given twice, and a body that is not JSON                                                                                                                                                                                                                                                                                                                                                                                              |
| `401`  | no token, or one that is unknown, expired or revoked. The answer does not say which                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `403`  | the token was created without a scope the route needs, or the server only lets the API read. `detail` says which                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `404`  | no such route, or nothing with this `id`. Another member's answers the same. Also every route when the API is turned off                                                                                                                                                                                                                                                                                                                                                                                                            |
| `405`  | a method the route does not take. `Allow` lists the ones it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `409`  | this cannot be added, changed or [deleted](#deleting) as it is, or what this key added was deleted. `detail` says which. Also a new category or tag once the member has 2,500, a new account past 500, archived ones included, a new net worth account past 500, removed ones included, a net worth balance past 20,000, a goal past 500, deleted ones included, a rule past 500, predefined ones included, a planned payment past 50, a payment marked past 250, an exchange rate past 5,000, and a deletion past 10,000 that wait |
| `413`  | the file is larger than a receipt can be                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `415`  | the body is not sent as `application/json`, or a file is not one a receipt can be                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `422`  | this `Idempotency-Key` was sent before with other fields, or on another route                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `429`  | too many requests, too many changes or deletions in 24 hours, or too many files in 15 minutes. `Retry-After` gives the seconds to wait                                                                                                                                                                                                                                                                                                                                                                                              |
| `500`  | the server failed. Its log says why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

A few requests are refused before the API sees them, and answer in plain text: a
body over 16 KiB, or over the size of a receipt for a receipt (`413`), or with no length (`411`), an address that cannot
be read (`400`), and a method other than `GET` sent like a web form (`403`).

## Limits

| Limit                     | By default                                                                  | Setting                                          |
| ------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------ |
| Requests in a minute      | 60 for one member                                                           | `BP_API_RATE_LIMIT_PER_MINUTE`                   |
| Requests at the same time | 3 for one member                                                            | `BP_API_CONCURRENT_REQUESTS`                     |
| Changes in 24 hours       | 200 for one member, counted from the first until a day has passed           | `BP_API_WRITES_PER_DAY`                          |
| Deletions in 24 hours     | 50 for one member, counted the same way. One that skips the wait counts too | `BP_API_DELETIONS_PER_DAY`                       |
| Wait before a deletion    | 7 days                                                                      | `BP_API_DELETE_DELAY_DAYS`                       |
| Deletions that wait       | 10,000 for one member                                                       | none                                             |
| Files in 15 minutes       | twice what one member can hold, in number and in size                       | `BP_RECEIPTS_MEMBER_QUOTA_MB`, for the size      |
| Active tokens             | 20 for one member                                                           | `BP_API_TOKENS_PER_MEMBER`                       |
| Life of a token           | 1 to 365 days, 90 offered first. It always ends                             | `BP_API_TOKEN_MIN_DAYS`, `BP_API_TOKEN_MAX_DAYS` |
| Name of a token           | 60 characters                                                               | none                                             |

The person who runs the instance can change them, keep the API for reading alone
or turn it off with `BP_API`: see [The API](../configuration.md#the-api).

All the tokens of a member share the limits on requests, changes, deletions and files.

A split, a link, a receipt or a statement balance refused for what the account holds counts as a
change too, or a token that only writes could guess an amount by trying. So does a file that is
damaged or is no receipt.

## Tokens

| Rule               | Value                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------- |
| Shape              | `bp_pat_`, then 43 characters and a 6-character checksum                                     |
| Randomness         | 256 bits                                                                                     |
| Stored as          | its SHA-256. Nobody can read a token back, the person who runs the instance included         |
| Creating one needs | the current password, plus a code when two-factor is on                                      |
| Revoking one needs | nothing more than being signed in: it only takes access away                                 |
| Revoked with       | a password change, two-factor turned on or off, **Log out other sessions**, a password reset |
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

- **Change what a transaction is.** Its date, label, amount and account stay as added: delete it, then add it
  again.
- **Delete an account that transactions belong to, an import or a statement balance.** An account is archived.
  The two others are removed in the app, and so is an adjustment that a checked statement covers.
- **Give a token more than it had.** An update of the app never adds a permission
  to a token that exists.
- **Touch the account's security.** Passwords, two-factor authentication, access
  tokens, administration and bank consents need a signed-in page.
- **Return everything.** The bank's raw data, account number fragments and where
  alerts are sent are left out. The [full export](../using/backup-restore.md) has what
  a backup needs.

## What shows in the app

**Recent security activity**, in **Settings**, counts the changes made and the
deletions asked for through the API each day, with the device and the network of the first one. The details of a
transaction name the access token that added it.

## What the log keeps

Creating, using and revoking a token are logged, and so is a token that is
refused. Each change is logged too, without what it holds. Many in the same minute are summed
up in one line. The use of one token is written at most once an hour. A request with no token at all, a wrong parameter and a wrong method are not: they grant nothing
and would fill the log. The token itself is never written. See
[the log reference](../logging.md).
