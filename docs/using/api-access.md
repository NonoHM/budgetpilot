# Read your account from a script

Show your net worth in Home Assistant, refill a spreadsheet, or run your own
report. You create an **access token**, and a script sends it to read your
accounts, transactions, budgets and net worth.

A token only reads. It cannot change anything, sign in, or see another member's
data.

## Create a token

If **API access** is not in Settings, the person who runs your instance has turned
it off.

1. In **Settings**, open the **Account and security** tab, then select
   **API access**.
2. Select **Create a token**. Name it after what will use it.
3. Under **Can read**, leave out what the script does not need. The net worth
   sensor below only needs **Net worth**.
4. Choose when it expires: 30 days, 90 days, a year, or **Another date** to pick
   the day on a calendar. The person who runs your instance can set a shorter or a
   longer limit than a year.
5. Confirm with your password, and a code if you use two-factor authentication.
6. **Copy the token now.** It is shown only once.

Make one token per script. You can then revoke one without stopping the others.

## Try it

The window that shows the token also has a ready-made command. Copy it, then
paste it in a terminal:

```sh
curl -H "Authorization: Bearer <your-token>" https://budget.example.com/api/v1/accounts
```

The command reads the first thing you left checked. With **Accounts**, it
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
- **Give each token only what its script reads**, and the shortest life that
  suits it.
- **Keep it out of the script itself**, above all if you share the script or save
  it in Git.

## Stop a token

On the **API access** page, select **Revoke** beside its name. It stops at once.
Revoke a token as soon as you lose a device that holds it, or if you pasted it
somewhere by mistake.

A token also ends:

- on the day you chose. The page says so during the last week, so you can create
  a new one in time;
- when you change your password, turn two-factor authentication on or off, or
  select **Log out other sessions**;
- when an administrator resets your password;
- when the person who runs your instance lowers the longest life allowed, if the
  token is already older.

Logging out **one** session leaves your tokens alone.

## If it does not work

The answer says what is wrong, in `detail`. The most common ones:

| Status | What to do                                                                                     |
| ------ | ---------------------------------------------------------------------------------------------- |
| `401`  | Check that the whole token was copied, after `Bearer` and a space. If it ended, create another |
| `400`  | A parameter is misspelled or has a wrong value. `detail` names it                              |
| `403`  | The token was created without this. `detail` names what is missing. Create another one         |
| `404`  | Check the address. The API may also be turned off on this server: `detail` says so             |
| `429`  | Wait the seconds given in the `Retry-After` header, and ask less often                         |

---

For every route, parameter and field, see the [API reference](../reference/api.md).
