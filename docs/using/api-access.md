# Use your account from a script

Show your net worth in Home Assistant, refill a spreadsheet, or add an expense
from your phone. You create an **access token**, and a script sends it to read
your accounts, transactions, budgets, net worth, savings goals, recurring payments
and more, or to add to some of them.

A token reads, and changes or deletes something only if you allow it when creating it. It
cannot sign in or see another member's data. What it replaces,
such as a name, a note or a budget's limit, is not kept. What you let it delete
[waits first, a week by default](#delete-something), and you can keep it. A tag that nothing
uses any more goes at once, as in the app. A net worth balance
is: the earlier one stays on the curve.

## Create a token

If **API access** is not in Settings, the person who runs your instance has turned
it off.

1. In **Settings**, open the **Account and security** tab, then select
   **API access**.
2. Select **Create a token**. Name it after what will use it.
3. Under **Permissions**, keep only what the script needs. Open a group, then
   choose **Nothing**, **Read**, **Change**, **Read and change** or **Read, change and
   delete** on each line. Some lines offer fewer choices. **Delete without waiting** appears once a line allows deletion. The net worth sensor below only needs **Net worth** set to **Read**.
4. Check the four groups. **Accounts**, **Transactions**, **Budgets** and **Net
   worth** start on **Read**, and everything else on **Nothing**. Closed, a group
   says what is chosen in it.
5. Choose when it expires: 30 days, 90 days, a year, or **Another date** to pick
   the day on a calendar. The person who runs your instance can set a shorter or a
   longer limit than a year.
6. Confirm with your password, and a code if you use two-factor authentication.

   ![The Create a token window: its name, and one group of permissions open, with a choice on each line](../screenshots/api/create-token-desktop.png)

7. Select **Create**.
8. **Copy the token now.** It is shown only once.

   ![The Token created window: the token, hidden in this picture, and a command to try it](../screenshots/api/token-created-desktop.png)

Make one token per script. You can then revoke one without stopping the others.

## Try it

The window that shows the token also has a ready-made command. Copy it, then
paste it in a terminal:

```sh
curl -H "Authorization: Bearer <your-token>" https://budget.example.com/api/v1/accounts
```

The command reads the first thing the token can read, so there is none for a token
that reads nothing. With **Accounts**, it
answers:

```json
{
	"data": [
		{ "id": "cmb1x0v3k0001", "name": "Current account", "currency": "EUR", "archived": false }
	]
}
```

A terminal remembers the commands you type, token included. For anything you
keep, read the token from a file or an environment variable, as below.

## Save your transactions to a spreadsheet

This script writes the transactions of one year to `transactions.csv`. It needs
Python 3, and a token that can read **Transactions**.

1. Save it as `transactions.py`, and change the address and the dates:

   ```python
   import csv
   import json
   import os
   import urllib.parse
   import urllib.request

   ADDRESS = "https://budget.example.com"
   FIRST_DAY, LAST_DAY = "2026-01-01", "2026-12-31"
   TOKEN = os.environ["BUDGETPILOT_TOKEN"]


   def transactions():
       query = {"from": FIRST_DAY, "to": LAST_DAY, "limit": 200}
       while True:
           request = urllib.request.Request(
               f"{ADDRESS}/api/v1/transactions?{urllib.parse.urlencode(query)}",
               headers={"Authorization": f"Bearer {TOKEN}"},
           )
           with urllib.request.urlopen(request) as answer:
               page = json.load(answer)
           yield from page["data"]
           if page["nextCursor"] is None:
               return
           query["cursor"] = page["nextCursor"]


   def cell(value):
       # Some banks let the payer write the label. Starting like this, it would run as a formula.
       return "'" + value if value and value[0] in "=+-@\t\r" else value


   columns = ["date", "label", "amount", "currency", "category"]
   with open("transactions.csv", "w", newline="", encoding="utf-8-sig") as file:
       writer = csv.DictWriter(file, columns, extrasaction="ignore")
       writer.writeheader()
       for row in transactions():
           row["label"], row["category"] = cell(row["label"]), cell(row["category"])
           writer.writerow(row)
   ```

2. Run it, and paste the token when it waits for one.

   On Linux or macOS:

   ```sh
   read -rs BUDGETPILOT_TOKEN && export BUDGETPILOT_TOKEN
   python3 transactions.py
   ```

   The first line waits for you to paste the token and press Enter. It shows
   nothing and keeps the token out of the history.

   On Windows, in PowerShell:

   ```powershell
   $env:BUDGETPILOT_TOKEN = Read-Host "Token"
   python transactions.py
   ```

## Read the rest

Each command needs one permission set to **Read**. They run on Linux or macOS,
with the token in `BUDGETPILOT_TOKEN` as above.

Your categories, with **Transactions**:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/categories
```

Your tags, with **Transactions**:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/tags
```

The net worth curve since a day, with **Net worth history**:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  "https://budget.example.com/api/v1/net-worth/history?from=2026-01-01"
```

Your savings goals, with **Savings goals**. A goal that follows a net worth
account shows the balance of that account:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/goals
```

Your categorization rules, with **Rules**. When several match a transaction, the
oldest applies:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/rules
```

The notes of your transactions, with **Notes**:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/notes
```

The recurring payments of a month, with **Recurring payments**. `toPay` is what is
left to pay in it:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  "https://budget.example.com/api/v1/recurring?month=$(date +%Y-%m)"
```

The payments you planned by hand, with **Recurring payments**:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/recurring/schedules
```

Your alerts, with **Alerts**. They can show the name of a bank, a balance or an
expense:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/alerts
```

Which alerts are on, with **Alerts**:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/alerts/settings
```

What came in and went out over a period, with **Reports**. Leave out the dates for
this month:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  "https://budget.example.com/api/v1/reports?from=2026-01-01&to=2026-03-31"
```

What came in and went out in each of the last 12 months and this one, with
**Reports**:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/reports/monthly
```

The balance expected over the next 90 days, with **Reports**:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/reports/forecast
```

The exchange rates you entered, with **Exchange rates**:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/exchange-rates
```

Your imports, with **Imports**: what each one brought, and what it left out:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/imports
```

Your bank connections, with **Bank connections**: whether each still works, and its last
sync:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/bank-connections
```

The last statement balance recorded for each account, with **Statement balances**. When
`difference` is not zero, transactions were added, changed or deleted since:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/statement-balances
```

The receipts of your transactions, with **Receipts**. One that is not linked yet is not in the
list:

```sh
curl -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  https://budget.example.com/api/v1/receipts
```

The file of a receipt, with **Receipts**. Replace `<receipt-id>` with an `id` of the list. The
file lands in the current folder under its name, where an accented letter can become `_`:

```sh
curl -fOJ -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  "https://budget.example.com/api/v1/receipts/<receipt-id>/file"
```

Categories, alerts and reports come all at once. The others come 50 at a time: when `nextCursor` is
not `null`, add `cursor=<nextCursor>` to the address to read the next ones.

To see both sides of a transfer between two of your accounts, look at
`transferPairId` on a transaction: it is the `id` of the other side.

## Add an expense

This needs a token with **Transactions** set to **Change**. On Linux or macOS,
with the token in `BUDGETPILOT_TOKEN` as above:

```sh
curl -X POST https://budget.example.com/api/v1/transactions \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"date": "2026-01-15", "label": "Bakery", "amount": "-4.20"}'
```

On Windows, in PowerShell:

```powershell
$headers = @{
  Authorization = "Bearer $env:BUDGETPILOT_TOKEN"
  "Idempotency-Key" = [guid]::NewGuid()
}
$body = '{"date": "2026-01-15", "label": "Bakery", "amount": "-4.20"}'
Invoke-RestMethod https://budget.example.com/api/v1/transactions -Method Post `
  -Headers $headers -ContentType "application/json" -Body $body
```

It answers with the `id` of the new transaction. You can also give its `category`,
`tags` and `note`.

`Idempotency-Key` keeps a transaction from being added twice. If the connection
drops before the answer, send the same request with the **same** key: it is added
once.

## File a transaction

Give the `id` of a transaction and what changes. The rest is kept:

```sh
curl -X PATCH https://budget.example.com/api/v1/transactions/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"category": "Groceries", "tags": ["Holiday"]}'
```

The category must exist. The tags replace the ones it has.

## Split a transaction

This needs a token with **Splits, natures and transfers** set to **Change**. Give every part, with
the sign the transaction has: they have to add up to its amount.

```sh
curl -X PATCH https://budget.example.com/api/v1/transactions/<id>/details \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"splits": [{"category": "Groceries", "amount": "-60.00"}, {"category": "Pets", "amount": "-20.00"}]}'
```

Send `{"splits": []}` to undo it. `{"nature": "refund"}` says what the money was for, and `null` goes back to
the nature of its category.

## Link the two sides of a transfer

This needs the same permission. Give the `id` of one side in the address and the other in the body:

```sh
curl -X PATCH https://budget.example.com/api/v1/transactions/<id>/details \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"transferPairId": "<other-id>"}'
```

Send `null` to unlink them.

## Attach a receipt

This needs a token with **Receipts** set to **Change**. Replace `ticket.pdf` with a photo or a PDF:

```sh
curl -X POST https://budget.example.com/api/v1/transactions/<id>/receipts \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/octet-stream" \
  -H "File-Name: ticket.pdf" \
  -H "Idempotency-Key: $(uuidgen)" \
  --data-binary @ticket.pdf
```

On Windows, in PowerShell:

```powershell
$headers = @{
  Authorization = "Bearer $env:BUDGETPILOT_TOKEN"
  "Idempotency-Key" = [guid]::NewGuid()
  "File-Name" = "ticket.pdf"
}
Invoke-RestMethod https://budget.example.com/api/v1/transactions/<id>/receipts -Method Post `
  -Headers $headers -ContentType "application/octet-stream" -InFile ticket.pdf
```

In `File-Name`, write a space or an accented letter percent-encoded: `caf%C3%A9.pdf`.

## Add or rename a category

This needs a token with **Categories** set to **Change**. The name follows the rules
of the app: 80 characters at most, and no other category has it.

```sh
curl -X POST https://budget.example.com/api/v1/categories \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name": "Pets", "nature": "spending"}'
```

To rename one, give its `id`. [The list of categories](#read-the-rest) shows it:

```sh
curl -X PATCH https://budget.example.com/api/v1/categories/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "Pets and vet"}'
```

Its transactions, rules and budget follow the new name. The app shows this before you
rename. A script has nobody to ask, so the answer says how many there are:

```json
{
	"data": {
		"id": "cmb1x0v3k0002",
		"affected": { "transactions": 42, "splits": 3, "rules": 1, "budgets": 1 }
	}
}
```

## Add or rename a tag

This needs a token with **Tags** set to **Change**:

```sh
curl -X POST https://budget.example.com/api/v1/tags \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name": "Holiday", "color": "azure"}'
```

To change one, give its `id`, and a `name`, a `color` or both:

```sh
curl -X PATCH https://budget.example.com/api/v1/tags/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "Summer holiday"}'
```

## Add or archive an account

This needs a token with **Accounts** set to **Change**. Without a `currency`, the
account is in your base currency:

```sh
curl -X POST https://budget.example.com/api/v1/accounts \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name": "Joint account", "currency": "EUR"}'
```

No token deletes an account. It is archived, and its transactions stay. Send `false` to bring it
back:

```sh
curl -X PATCH https://budget.example.com/api/v1/accounts/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"archived": true}'
```

The same command renames it with `name`, or links it to your net worth with
`netWorthAccountId`, the `id` of a net worth account. For an account that your bank updates,
each update then sets that net worth account's balance.

## Record a statement balance

This needs a token with **Statement balances** set to **Change**. Give the `id` of the account,
the last day of the statement and what it says:

```sh
curl -X PATCH https://budget.example.com/api/v1/statement-balances/<account-id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"date": "2026-01-31", "balance": "1500.00"}'
```

The first one sets the starting balance. After that, `409` says why in its `detail`. When the
transactions do not add up to the balance, one is missing or there twice: the page of the account
shows the difference.

## Update what an asset is worth

For a savings account, a home or a car that no bank updates. This needs a token with
**Net worth** set to **Change**, and the `id` that `GET /api/v1/net-worth` gives:

```sh
curl -X PATCH https://budget.example.com/api/v1/net-worth/accounts/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"balance": "15200.00"}'
```

To fill in the past of the curve, add the day: `{"balance": "14800.00", "date":
"2025-12-31"}`.

To add one, send its name, type and balance, with a key as for an expense:

```sh
curl -X POST https://budget.example.com/api/v1/net-worth/accounts \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name": "Car", "type": "other", "balance": "8000"}'
```

## Set a budget

This needs a token with **Budgets** set to **Change**. Add one to a category:

```sh
curl -X POST https://budget.example.com/api/v1/budgets \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"category": "Groceries", "limit": "400"}'
```

Change its limit, with the `id` that `GET /api/v1/budgets` gives:

```sh
curl -X PATCH https://budget.example.com/api/v1/budgets/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"limit": "450"}'
```

## Add or update a savings goal

This needs a token with **Savings goals** set to **Change**:

```sh
curl -X POST https://budget.example.com/api/v1/goals \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name": "Bike", "target": "900", "targetDate": "2027-06-01"}'
```

Update what is saved, with the `id` that `GET /api/v1/goals` gives:

```sh
curl -X PATCH https://budget.example.com/api/v1/goals/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"current": "250"}'
```

To let the goal follow a savings account instead, send `netWorthAccountId`, the `id` that
`GET /api/v1/net-worth` gives it.

## Add a rule and apply it

This needs a token with **Rules** set to **Change**. The rule files the transactions to come:

```sh
curl -X POST https://budget.example.com/api/v1/rules \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name": "Bakery", "match": "bakery", "category": "Groceries"}'
```

Turn it off, with the `id` it answered:

```sh
curl -X PATCH https://budget.example.com/api/v1/rules/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"enabled": false}'
```

To file the past transactions too, apply the rules. This changes transactions, so the token
also needs **Transactions** set to **Change**:

```sh
curl -X POST https://budget.example.com/api/v1/rules/apply \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{}'
```

It files what the **Rules** page would, and says how many: `{"data": {"changed": 42, "repeated": false}}`.
What you filed by hand is left alone. There is no undo: the **Rules** page shows
first how many transactions a rule you edit would file.

## Mark a recurring payment as paid

This needs a token with **Recurring payments** set to **Change**, and the `id` that
`GET /api/v1/recurring` gives today:

```sh
curl -X PATCH https://budget.example.com/api/v1/recurring/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status": "paid"}'
```

Send `ignored` to skip it this time. To put back a payment marked as paid or ignored, open
**Upcoming** in the app.

## Plan a payment

This needs the same permission. Give a word that is in the label at your bank, so the app finds the
payment when it comes:

```sh
curl -X POST https://budget.example.com/api/v1/recurring/schedules \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name": "Gym", "type": "expense", "amount": "30", "cadence": "monthly", "firstDate": "2027-01-05"}'
```

Change its amount, with the `id` that `GET /api/v1/recurring/schedules` gives:

```sh
curl -X PATCH https://budget.example.com/api/v1/recurring/schedules/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"amount": "32"}'
```

## Choose your alerts

This needs a token with **Alerts** set to **Change**. An amount comes with its currency, and
`null` turns that alert off:

```sh
curl -X PATCH https://budget.example.com/api/v1/alerts/settings \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"budgetLimit": true, "lowBalance": "100", "currency": "EUR"}'
```

Where alerts are sent is chosen in the app only.

## Enter an exchange rate

This needs a token with **Exchange rates** set to **Change**. The rate is how much of the currency
one euro buys:

```sh
curl -X POST https://budget.example.com/api/v1/exchange-rates \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"currency": "USD", "from": "2026-01-02", "rate": "1.0832"}'
```

Correct it, with the `id` it answered:

```sh
curl -X PATCH https://budget.example.com/api/v1/exchange-rates/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"rate": "1.0835"}'
```

## Delete something

This needs a token whose line is set to **Read, change and delete**, or **Change and delete** where there
is nothing to read. Give the `id`:

```sh
curl -X DELETE https://budget.example.com/api/v1/tags/<id> \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json"
```

On Windows, in PowerShell:

```powershell
Invoke-RestMethod https://budget.example.com/api/v1/tags/<id> -Method Delete `
  -Headers @{ Authorization = "Bearer $env:BUDGETPILOT_TOKEN" } -ContentType "application/json"
```

Nothing is deleted yet. The answer gives the first day it can be, and what else it changes:

```json
{
	"data": {
		"id": "cmb1x0v3k0002",
		"deleted": false,
		"deletesOn": "2027-01-06",
		"affected": { "transactions": 12, "rules": 0 }
	}
}
```

The same works for `transactions`, `receipts`, `categories`, `budgets`, `net-worth/accounts`, `goals`,
`rules`, `recurring/schedules` and `exchange-rates`. A transaction that your bank or a file brought cannot be
deleted this way, because the next sync or import could add it again.

### Keep what a script asked to delete

An [alert](./alerts.md) tells you when a token asks for a deletion.

1. Select the alert, or open **Settings** > **Account and security** > **API access**.
2. Under **Deletions asked for**, select the token.
3. Select **Keep** beside what should stay, or the button above the list to keep all it shows.

   ![What a token asked to delete, the day each can go, and a Keep button](../screenshots/api/deletions-desktop.png)

With more than 10 deletions, search them by name. With several types or several tokens, filter by
type or by token. The button above the list then keeps only what was found, on every page.

Keeping one thing cancels its own deletion, until a script asks again. Another one that waits can still take
it along, as in the app: a category goes with its budget, a transaction with its receipts, and the last rule
that uses a tag with that tag. Keep both.

After an absence, you still have a day at least
from the moment you open BudgetPilot, even past the day shown.

If you do not recognise the token, [revoke it](#stop-a-token): what it asked to delete is kept,
except what another token asked for too. What it deleted without waiting is gone.

### Delete without waiting

Under the permissions, tick **Delete without waiting** when you create the token. The script then adds
`?force=true` to the address each time it wants that:

```sh
curl -X DELETE "https://budget.example.com/api/v1/tags/<id>?force=true" \
  -H "Authorization: Bearer $BUDGETPILOT_TOKEN" \
  -H "Content-Type: application/json"
```

**It is gone at once, and only a backup can bring it back.** Leave the box clear unless the script deletes things
it added itself.

## Show your net worth in Home Assistant

1. In `secrets.yaml`, add the token, with the word `Bearer` before it:

   ```yaml
   budgetpilot_token: Bearer <your-token>
   ```

2. In `configuration.yaml`, add the sensor, with the address of your instance:

   ```yaml
   rest:
     - resource: https://budget.example.com/api/v1/net-worth
       scan_interval: 3600
       headers:
         Authorization: !secret budgetpilot_token
       sensor:
         - name: Net worth
           unique_id: budgetpilot_net_worth
           value_template: '{{ value_json.data.total }}'
           unit_of_measurement: EUR
   ```

3. Restart Home Assistant. **Net worth** appears in the list of entities, and
   is read again every hour.

## Keep it safe

- **Use an `https://` address** as soon as the script runs on another machine.
  Over `http://`, anyone on the network can read the token. See
  [HTTPS with a reverse proxy](../reverse-proxy.md).
- **Give each token only what its script needs**, and the shortest life that
  suits it. One that changes or deletes something deserves a shorter one.
- **Keep it out of the script itself**, above all if you share the script or save
  it in Git.

## Stop a token

On the **API access** page, select **Revoke** beside its name. It stops at once,
and what it asked to delete is kept.
Revoke a token as soon as you lose a device that holds it, or if you pasted it
somewhere by mistake. If it could change something, look at **Recent security
activity** in Settings: it counts the changes made and the deletions asked for through the API.

A token also ends:

- on the day you chose. The page says so during the last week, so you can create
  a new one in time;
- when you change your password, turn two-factor authentication on or off, or
  select **Log out other sessions**;
- when your password is reset, by an administrator or on the server;
- when an administrator logs you out everywhere, or suspends your account;
- when the person who runs your instance lowers the longest life allowed, if the
  token is already older.

Logging out **one** session leaves your tokens alone.

## If it does not work

The answer says what is wrong, in `detail`. The most common ones:

| Status | What to do                                                                                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401`  | Check that the whole token was copied, after `Bearer` and a space. If it ended, create another                                                                                                           |
| `400`  | A parameter or a field is misspelled, missing or has a wrong value. `detail` names it                                                                                                                    |
| `403`  | The token was created without this, or your instance only lets the API read. `detail` says which. For a missing permission, create another token. With no `detail`, add `Content-Type: application/json` |
| `404`  | Check the address. The API may also be turned off on this server: `detail` says so                                                                                                                       |
| `409`  | This cannot be added, changed or deleted as it is, or was deleted. `detail` says why                                                                                                                     |
| `413`  | The file is larger than your instance takes, 10 MB unless it was changed                                                                                                                                 |
| `415`  | The body is not of a type this address takes. `detail` lists them                                                                                                                                        |
| `429`  | Wait the seconds given in the `Retry-After` header, and ask less often                                                                                                                                   |

---

To ask questions instead of writing a script, see
[Ask an AI assistant about your accounts](./ai-assistant.md). For every route, parameter and field, see the [API reference](../reference/api.md).
