# Categorization rules

A rule says "when a transaction's label contains this text, put it in that
category". Rules run on import, so a bank file arrives already sorted.

![The rules page: Preview, Apply rules and New rule in the header, a search field and a Show predefined rules switch, above a table of rules](../screenshots/rules/overview-desktop.png)

## The rules that already exist

BudgetPilot ships **157 rules**, ready to use. They cover the merchants a
French account meets most often, and they are marked **Predefined** in the
list. You do not have to create anything to benefit from them.

The list shows only the rules you wrote yourself when you arrive. Turn the
**Show predefined rules** switch on to see the predefined ones too. A search
looks through every rule, predefined ones included, whatever the switch says.
The switch is off again the next time you open the page.

To sort the rules, select **Name**, **Category** or **Status** at the top of
the table. **Status** puts the rules that run first, then the paused ones, then
the ones you turned off. On a phone, use the menu beside the count, which
appears when more than 10 rules are listed.

![The rules page with predefined rules hidden, showing a single rule of your own](../screenshots/rules/own-rules-only-desktop.png)

## Write a rule

1. Select **New rule**.
2. Give it a **Name**, for your own benefit. Nothing matches against it.
3. Put the text to look for in **Text to match**.
4. Choose a **Target category**.
5. Optionally choose a **Target nature**.
6. Select **Create**.

![The New rule dialog: Name, Text to match with an r toggle, Target category, Target nature, Tags and More conditions](../screenshots/rules/new-rule-desktop.png)

Matching **ignores case and accents**, so `carrefour` matches
`CARREFOUR MARKET` and `Crème` matches `CREME`. It is a _contains_ match:
the text has to appear somewhere in the label, not be the whole of it.

The small **r** beside the field turns the text into a regular expression
instead. Sixteen of the predefined rules use one, which is how a single rule
covers several spellings of the same thing.

## Narrow a rule, or have it add tags

Some labels mean different things on different accounts, or only matter
above a certain amount. In the rule dialog, open **More conditions**:

1. In **Account**, choose the one account the rule applies to. **Any account** keeps it on all of them.
2. In **Money in or out**, choose **Money out** or **Money in**.
3. In **Amount from** and **Amount to**, enter the smallest and largest amount the rule accepts. Leave either one empty for no limit.

A transaction must meet every condition you set. Amounts are compared
without their sign, and both limits are included: **Amount to** set to 50
accepts a debit of exactly 50.

To have the rule tag what it matches, choose the tags in **Tags**. The
rule adds them next to any tags a transaction already has, up to the limit
of tags per transaction.

The rules list shows a rule's conditions and tags under its matched text.

## Let the app write the rule

Correct a category, and BudgetPilot can turn the correction into a rule. There
is no text to type.

**On the transaction.** After you set a category by hand, the details can ask
_Always categorize "carrefour market" as Groceries?_

1. Select **Create rule**, or **Not now** to leave it.
2. If the rule also matches past transactions, the app says how many. Select
   **Categorize them too** to file them.

![The question asked under the category of a transaction, with Create rule and Not now](../screenshots/rules/offer-desktop.png)

**On the Rules page.** **From your corrections** lists up to three rules, for
texts you filed under the same category at least twice. Each one says how many
transactions it would categorize.

![The From your corrections box above the list of rules: a text filed twice under the same category, with Create rule and Ignore](../screenshots/rules/suggested-desktop.png)

- **Create rule** creates it and files those transactions at once.
- **Ignore** removes that text from the list for good.

The app suggests nothing when you filed the same text under two categories, or
when an active rule already covers it.

## Apply a change to past transactions

An edited rule applies from your next import. To update the transactions it
already filed, select **Apply to _n_ transactions** in the message that appears
after you save. The message shows only when something would change.

- Transactions you categorized yourself are left alone.
- On a transaction the rule had already filed, only the category changes, and
  the tags you just added to the rule are added. A tag you had removed does not
  come back, and the nature stays as it is.

## See what a rule would do before it does it

**Preview** counts the transactions the rules match and lists the five latest, with the category each
one has before the change and the category it would get.

![The preview table: one row moving a bakery from Groceries to Dining out and four rows whose current and target categories are the same](../screenshots/rules/preview-desktop.png)

Read the **Current** and **Target** columns together. A row where they are
the same is a rule matching something already in the right place, which
changes nothing. Rows where they differ are the actual work.

**Apply rules** then performs it, after you confirm with **Apply**.

## What a rule will never do

**A rule never overwrites a category you set by hand.** The page says so
under its title: your corrections always win.

You can check this yourself. Preview a rule, note how many transactions it
reports, set one of them to a category yourself on the transactions screen,
and preview again. The count goes down by one, and that transaction is no
longer among them.

## When two rules match

The oldest rule that is on wins. The predefined rules came with your account, so
one of them usually wins over a rule you wrote. To let yours win:

1. Select **Preview**, and look for the name of the rule that applies.
2. Turn on **Show predefined rules**, and find that rule.
3. Turn it off with its switch.

## Turn one off instead of deleting it

Each rule has a switch in the **Status** column. Turning it off keeps the
rule and stops it running, which is the reversible version of **Delete**.

To edit or delete a rule on a computer, use the two icons at the end of its
row; hold the pointer over one to see its name. On a phone, open the menu at
the top right of the rule's card.

A rule whose target category was deleted reads **Paused**. Its switch stays
on, but it does not run until you edit it to point at another category. The
info icon beside it says why.

**Restore suggested rules** brings back the predefined rules you deleted. It
appears once **Show predefined rules** is on.

## On a phone

![The rules page on a phone: the buttons and the search stacked at the top, then one card per rule, with its switch and a ⋮ menu](../screenshots/rules/overview-mobile.png)

The same controls, stacked, with one card per rule.

---

For what each column means and the exact matching rules, see the
[rules reference](../reference/rules.md).
