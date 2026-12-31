# Categories: names, type and deletion

The rules behind category names, types and deletion. For the steps, see
[categories](../using/categories.md).

## Where the page is

| Where               | How                                                   |
| ------------------- | ----------------------------------------------------- |
| Computer            | **Categories**, under **Organize** in the left column |
| Phone               | **More** in the bottom bar, then **Categories**       |
| An open transaction | **Manage categories**, beside the category field      |

## Names

| Rule       | Value               |
| ---------- | ------------------- |
| Length     | 1 to 80 characters  |
| Uniqueness | Required            |
| Renaming   | Allowed at any time |

Renaming is safe by construction: transactions, budgets and split parts
reference the category, not its spelling, so all of them follow.

### Uniqueness and the built-in names

**A category has one name: the one stored, which is the one shown.** Nothing
is translated, including the fourteen BudgetPilot creates for you. They are
created under French names and are ordinary rows from that moment on: you
rename and delete them like any other, and nothing downstream can tell one
from a category you typed yourself.

Uniqueness is therefore checked against the name you see, and the dialog's
promise that a name must be unique means what it says in every language.

**If you read the app in English, the fourteen start out reading in French.**
The **Categories** page offers, once, to rename them all into the language
you are reading; accepting is an ordinary rename, so budgets, rules,
category types and any transaction you pinned by hand all follow. Dismissing
the offer keeps the names as they are and it does not come back. If you later
rename one back by hand, or switch language, the offer returns for what it
still applies to.

## Type

The **Type** column holds the category's nature. Eight values are selectable
per category: **None**, **Income**, **Actual spending**, **Transfer**,
**Investment**, **Refund**, **Fees**, **Unclassified**.

**None** is the default for a category you create. It means the category has
no opinion, and the transaction's own sign decides whether it is money in or
money out.

The dashboard's **Breakdown by type** panel shows **six** lines, not eight:
Actual spending, Investments, Transfers, Refunds, Fees, Unclassified. Income
is not a spending nature, and None is the absence of one.

## Deleting

| Situation                | What happens                                          |
| ------------------------ | ----------------------------------------------------- |
| No transactions          | Deleted                                               |
| Has transactions         | Deleted; the transactions move to **Uncategorized**   |
| Targeted by rules        | Deleted; the dialog counts the rules, which pause     |
| Used by parts of a split | **Refused**, with a link to the transactions          |
| **Uncategorized** itself | Not offered; on a phone it carries a **System** badge |

The confirmation states the transaction count before you commit. No
transaction is ever deleted with its category.

A paused rule keeps its switch on but does not run, and says that its
target category no longer exists. Edit the rule to point it at another
category. See [rules](./rules.md).

The split case is a refusal rather than a warning because a part's money
would otherwise have nowhere to go. See the
[split reference](./split-transactions.md#this-category-carries-n-split-parts).

## Row actions

| Where    | Rename and Delete                                                   |
| -------- | ------------------------------------------------------------------- |
| Computer | Two icons at the end of the row, each named for its row             |
| Phone    | The menu at the top right of the card, named **Actions for** {name} |

## Restoring

**Restore defaults** recreates any of the original fourteen that are
missing. Categories you added are untouched.

## Related

- [The dashboard](./dashboard.md), whose **Breakdown by type** panel is
  built from the type.
- [Reports](./reports.md), whose **Spending by type** chart is the same data
  over a period.
- [Categorization rules](./rules.md), which set a category and optionally a
  nature automatically.
