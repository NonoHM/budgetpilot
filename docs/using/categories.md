# Categories

A category answers "what kind of spending is this". Every transaction has
exactly one, and this page is where you manage the list.

![The categories page: a table of fourteen categories, each with a type selector, a transaction count, and Rename and Delete actions](../screenshots/categories/overview-desktop.png)

## Open the page

On a computer, select **Categories** under **Organize** in the navigation
column on the left. On a phone, select **More** in the bottom bar, then
**Categories**.

You can also follow **Manage categories** beside the category field of an
open transaction on the **Transactions** screen.

## What you start with

A new account has **fourteen** categories, ready to use. The
**Transactions** column tells you which ones you use, and a category you
never use costs nothing.

To sort the list, select **Name** or **Transactions** at the top of the table.
On a phone, use the menu beside the count. The search and this menu appear when
you have more than 10 categories.

## Create one

1. Select **New category**.
2. Enter a **Name**. It must be unique, from 1 to 80 characters.
3. Select **Create**. The category joins the list.

![The New category dialog, with a single Name field and a Create button](../screenshots/categories/new-category-desktop.png)

You set the type afterwards, from the list.

## Rename one

**Rename** changes the name everywhere it appears at once. Nothing is
detached and nothing is recategorized: a renamed category is still the same
category, so its transactions, its budget and any split parts pointing at it
follow the new name.

On a computer, **Rename** and **Delete** are the two icons at the end of each
row; hold the pointer over one to see its name. On a phone, they are in the
menu at the top right of each card.

## Set the type

The **Type** column is a list on every row. The dashboard's **Breakdown by
type** and the reports' **Spending by type** chart are built from it.

Eight values are available:

| Value               | Use it for                                  |
| ------------------- | ------------------------------------------- |
| **None**            | No opinion. Falls back to the amount's sign |
| **Income**          | Money coming in                             |
| **Actual spending** | Money genuinely leaving your budget         |
| **Transfer**        | Movement between your own accounts          |
| **Investment**      | Money you still own, in another form        |
| **Refund**          | Money coming back                           |
| **Fees**            | Bank and service charges                    |
| **Unclassified**    | Deliberately set aside                      |

The distinction that matters is **Transfer** and **Investment**: money moved
to a savings account is not spending, and until its category says so it is
counted as though it were. That is the difference between "I spent €2,000
this month" and "I spent €700 and saved €1,300".

## Delete one

**Delete** tells you what it is about to do before it does it.

![A confirmation reading "Delete “Groceries”?" listing 10 transactions that go to Uncategorized, 23 rules paused and a budget deleted](../screenshots/categories/delete-with-transactions-desktop.png)

Transactions are never deleted with the category. They are moved to
**Uncategorized**, and the dialog says how many. If categorization rules
target the category, the dialog also says how many will be paused. A budget
on the category is deleted with it, and the dialog says so.

One case is refused rather than confirmed: a category still used by the
parts of a **split transaction** cannot be deleted, because that money would
have nowhere to go. See
[splitting a transaction](./split-transactions.md).

**Uncategorized** itself cannot be renamed or deleted. On a phone, it carries a
**System** badge.

## Start over

**Restore defaults** puts back any of the original fourteen you deleted.
Categories you added are left alone.

## On a phone

![The categories page on a phone: one card per category, with its type, its transaction count and a ⋮ menu](../screenshots/categories/overview-mobile.png)

---

For the naming rules and how the type maps to what the dashboard shows, see
the [categories reference](../reference/categories.md).
