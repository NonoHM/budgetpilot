# Rules: matching and limits

How categorization rules match, what the page lists, and what a rule leaves
alone. For the steps, see [categorization rules](../using/rules.md).

## What ships

**157 predefined rules**, of which **16 use a regular expression**. They are
marked **Predefined** in the list and can be edited, deactivated or deleted
like any other. **Restore suggested rules** puts the missing ones back.

## What the list shows

| Show predefined rules | Search field | Rules listed               |
| --------------------- | ------------ | -------------------------- |
| Off (on arrival)      | Empty        | Your own rules only        |
| Off                   | Filled       | Every rule that matches    |
| On                    | Either       | Every rule, or every match |

The switch is off each time the page opens. **Restore suggested rules** is
shown only while the switch is on.

## Matching

| Property        | Behaviour                                |
| --------------- | ---------------------------------------- |
| Where it looks  | The transaction's label                  |
| How it compares | Contains, not equals                     |
| Case            | Ignored                                  |
| Accents         | Ignored, except by a regular expression  |
| Regex           | Optional, per rule, via the **r** toggle |

Accent folding means `creme` matches `CRÈME`, and case folding means
`carrefour` matches `CARREFOUR MARKET`. The create dialog states both, and
the shipped rules rely on them: every one of them stores its text in lower
case.

| Field         | Limit                                                       |
| ------------- | ----------------------------------------------------------- |
| Text to match | 1 to 80 characters, no angle brackets or control characters |
| Regex mode    | Case-insensitive; lookbehind `(?<=...)` is not supported    |

A pattern judged invalid or potentially unsafe is refused when you save.

## Conditions and tags

Optional, under **More conditions** and **Tags** in the rule dialog. A
rule matches a transaction when its text matches and every condition it sets
holds.

| Condition       | Holds when                                                                       |
| --------------- | -------------------------------------------------------------------------------- |
| Account         | The transaction is on that account                                               |
| Money in or out | **Money out**: an expense. **Money in**: an income. An amount of zero is neither |
| Amount from     | The amount without its sign is at least this value                               |
| Amount to       | The amount without its sign is at most this value                                |

| Field       | Limit                                                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| Amounts     | Greater than zero, at most 10,000,000,000; **Amount from** not above **Amount to**                                     |
| Amount unit | The account's currency. On any account, the unit the amounts were saved in, which is your base currency for a new rule |
| Tags        | At most 10 tags; a name that does not exist yet creates the tag                                                        |

A transaction in another currency never matches a rule with an amount. A
rule on an account is deleted with that account, never widened to every
account.

When a rule applies, its tags are added to each transaction it categorises.
Tags the transaction already carries are kept, a tag is never added twice,
and no transaction goes above 10 tags: a transaction already at 10 still
gets the category. A tag a rule uses is not deleted when the last
transaction carrying it lets go of it.

A backup carries each rule's conditions and tags. A restore refuses a file
whose rule names an account the file does not contain.

## The table

| Column       | What it holds                                               |
| ------------ | ----------------------------------------------------------- |
| Name         | Yours, for reading. Nothing is matched against it           |
| Matched text | The text or the pattern, with a **regex** badge             |
| Category     | The category a match is moved to                            |
| Nature       | The nature a match is given, or **None**                    |
| Status       | A switch, with **Paused** beside it when the rule is paused |
| Actions      | **Edit** and **Delete**, as two icons named for the row     |

On a phone, each rule is a card, and **Edit** and **Delete** are in its menu,
named **Actions for** {name}.

The search field above the table filters by name, text or category.

## Paused rules

Deleting a category pauses every rule that targets it. A paused rule keeps
its switch on and does not run. Under the switch it reads _Its target
category no longer exists._ Edit the rule to point it at another category.

A rule whose stored money direction is neither money in, money out nor both
is paused too. The application never writes such a value: it takes a change
made directly in the database, or a return to an older version. Edit the rule
and choose a direction, or delete it. Until then, the backup export is
refused and names the rule.

## Rules made from corrections

| Where it is offered                                 | When                                                                                                      |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A transaction's details, after you set its category | No rule already matches the transaction, and you never filed the same text under another category         |
| **From your corrections**, on the **Rules** page    | You filed the text at least twice, always under one category, and it matches an uncategorized transaction |

| Property          | Behaviour                                                                    |
| ----------------- | ---------------------------------------------------------------------------- |
| Text              | The longest run of words without a digit in the label, 4 characters at least |
| Suggestions shown | At most 3, those that match the most transactions first                      |
| **Ignore**        | Stops listing that text under **From your corrections**, for good            |

**From your corrections** also leaves out a text held by a rule you turned off.
A transaction's details can still offer it.

## Applying an edited rule

After an edit, **Apply to _n_ transactions** counts the transactions the rule
would change, those it filed earlier included. It never touches a category you
set or a suggestion you accepted.

| Transaction             | What is written                                        |
| ----------------------- | ------------------------------------------------------ |
| Filed earlier by a rule | The category, and the tags this edit added to the rule |
| Not filed yet           | The category, the nature and every tag of the rule     |

## Preview

**Preview** reports how many transactions the rules match and lists the five
latest with four columns: the truncated label, the **Current** category, the
**Target** category, and which rule matched.

**It counts matches, not changes.** A row whose Current and Target are the
same is matched by a rule that would move it where it already is, and
applying the rules would leave it untouched. So the headline count is an
upper bound on what will actually change.

A transaction whose nature you set is left out of the count, and out of the
run, when the matching rule sets a nature.

**Apply rules** opens a confirmation, _Apply rules?_, that states how many
transactions will be recategorized when the preview is open.

## The manual-category exclusion

**A rule never overrides a category set by hand.** Measured rather than
quoted: a preview reporting **23** affected transactions dropped to **22**
as soon as one of them was given a manual category on the transactions
screen, and that transaction left the list. Clearing the manual category put
it back to 23.

This is what makes running the rules over your whole history safe.

## Related

- [The transactions screen](../using/transactions.md), where a manual
  category is set and where the same accent-insensitive matching is used for
  search.
- [Splitting a transaction](../using/split-transactions.md): a split
  transaction is left alone by rules, both when they run and in the preview
  count.
