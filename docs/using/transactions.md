# The transactions screen

Everything you do with individual transactions happens here: finding
them, categorizing them, tagging them, splitting them, exporting them.
This page explains the tools on that screen. Tags and splits have their
own pages, linked below.

Labels below are the English ones. If you read the app in French you will
see the French wording in the same places.

## The list

![The Transactions screen: a dark card with the difference, income and expenses, a band for transactions to classify, a band for a transfer between accounts, the filters and the search, then the list](../screenshots/transactions/overview-desktop.png)

The list starts with the newest transactions, 25 per page. Select any row to open
its detail panel, on the right on a computer, as a sheet from the bottom on a phone.

On a phone, the rows are grouped under a heading for each day, so a row
carries no date of its own unless you [sort by amount](#sort-the-list). The page arrows appear both above and under the
list, so you can turn the page without scrolling back up.

![Transactions on a phone: the totals, one line for what is waiting, the search and the Filters button, then the first transaction under its day](../screenshots/transactions/overview-mobile.png)

Each row shows its amount in the currency of its account. The totals at the
top are in your base currency: a transaction in another currency is
converted at the rate of its date, and a line under them says how many
were converted or left out for want of a rate. See
[read a converted total](./currencies.md#read-a-converted-total).

Each row is named after the payee, cleaned of the wording your bank adds:
`CB CARREFOUR 12/03 PARIS` reads **Carrefour**. Open the transaction to see the
bank's own label under the name. Search, rules and the export use that label.

The Category column shows the transaction's category. If the transaction
is split it shows the category that took the most money, plus a badge.
See [splitting a transaction](./split-transactions.md).

## Find a transaction

To find a payment, for example a restaurant from last month, follow these steps:

1. In the search box, enter a word of its label, such as `pizza`.
2. Select **Search**. The list keeps only the transactions whose label contains it.
   On a phone, the button appears under the search box when you select the box.
3. Optional: select **Period**, choose a month or a range, and select **Apply**.
   On a phone, select **Filters** first, then **Period**, and finish with
   **Apply the period**.
4. Select the transaction to open its details.
5. To see the whole list again, select **Reset filters**. The link is there while
   a search, a category, a tag, an account or a period is set.

## Sort the list

On a computer, select the title of a column, **Date** or **Amount**. The arrow beside the
title shows the order. To reverse it, select the title again. The first
selection of **Amount** puts your largest expenses at the top.

On a phone, or where the **Date** column has no room, use the menu above the list. A phone
shows it from eleven transactions on:

| Choice             | First in the list   |
| ------------------ | ------------------- |
| **Newest first**   | The latest date     |
| **Oldest first**   | The earliest date   |
| **Expenses first** | The largest expense |
| **Income first**   | The largest income  |

Amounts in several currencies are compared in your base currency. A transaction
with no rate for its date goes last. The order stays while you filter, search,
or turn pages. **Reset filters** brings back the newest first. The **To classify**
list keeps its own order.

## Choose and move the columns

The columns can change on a computer or a wide tablet. On a phone, each
transaction is a card and stays as it is.

To choose the columns, follow these steps:

1. Above the list, select **Columns**.
2. Select a column to show it or to hide it. **Label** and **Amount** always show.
   **Account**, **Nature**, and **Note** are hidden at first.
3. To change the order, select the up or the down arrow beside a column.
4. Press Escape, or select anywhere else, to close the menu.

![The Columns menu open over the list: each column shown has a check and two arrows, and the hidden columns follow](../screenshots/transactions/columns-desktop.png)

You can also drag the title of a column. A line shows where the column lands.
To cancel, press Escape before you let go.

To bring back the first columns and their order, open **Columns**, and then
select **Restore columns**.

This browser keeps your choice, so another computer can have its own. Good to know:

- If you hide **Date**, the menu above the list still sorts by date.
- With many columns, the table scrolls sideways.
- **Not enough room** under the name of a column means that it is chosen but has no place on
  this screen. Widen the window, or close the details.
- While the details of a transaction are open beside the list, the columns you added
  step aside: the details already hold what they say.
- **Note** shows the start of [your own note](#write-a-note). What your bank wrote is in the
  details, under **Bank details**.
- The columns change neither the search nor the export.

## Add a transaction by hand

For a payment in cash, select **Add** at the top of the screen. The window is the one of
[the dashboard](./dashboard.md#add-or-import-from-here).

## Show more transactions per page

Under the list, open the menu that says **25 per page**, and then select 25, 50, or 100.
This browser keeps your choice. The menu appears when more than 25
transactions match, and not in the **To classify** list.

## Search

The search box matches the bank's **label** only, not amounts, not categories,
not notes.

By default, the search is forgiving: it ignores case and
accents, so `cafe` finds `Café Crème`. It matches anywhere in the label,
so `market` finds `CARREFOUR MARKET`.

To search with a regular expression, select **.\*** in the box. On a phone, it appears
when you select the box. This mode ignores
case but **not** accents, so `cafe` will not find `Café`. Use it for what a
plain search cannot express:

| Pattern             | Finds                        |
| ------------------- | ---------------------------- |
| `^SNCF`             | Labels starting with SNCF    |
| `AUCHAN\|CARREFOUR` | Either one                   |
| `[0-9]{4}$`         | Labels ending in four digits |

An invalid pattern is refused with a message rather than silently
matching nothing. A search is at most 120 characters in either mode.

## Filters

On a computer, the filters are on the left of the search box. Each filter you set shows
its value on its own button, with a × to remove just that one.

On a phone, every filter is behind the **Filters** button beside the search box.
Only the filters you set show under it, each with its ×.

| Filter       | What it does                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------- |
| **Type**     | All, Expenses, Income. A fourth, **To classify**, appears only while something is waiting for a category |
| **Category** | One category. Also matches transactions whose _part_ is in it, if they are split                         |
| **Period**   | A month, a preset range, or exact dates                                                                  |
| **Tag**      | One tag, with a count per tag inside the current filter                                                  |
| **Account**  | One account. Only appears once two accounts hold transactions                                            |
| **Split**    | All, Split, Not split. Only appears once you have at least one split transaction                         |

Filters combine. Category Groceries plus Period March plus Tag Portugal
gives you the intersection.

The dark card at the top shows **Difference**, what came in minus what went
out, then **Income** and **Expenses**. It always describes **what you are
currently looking at**: without a filter, that is your whole history. When a category filter is active
and a transaction is split, the total counts the part that matched, not
the whole transaction, and the row itself changes to show that same part
with the transaction's full amount beneath it. That is deliberate, and
[why it works that way](../explanation/filtered-row-amounts.md) is worth
one read if it looks wrong to you.

### To classify

The **To classify** type is the pile of transactions with no category
yet. It is where you go to clean up after an import.

1. On **Transactions**, select **Classify** in the **Transactions to classify**
   band. The band is there only while something is waiting. On a phone, first
   select the line that says how many are waiting, such as **12 to classify**.
2. For each row, read the category proposed and where it comes from.
3. Select **Accept** if the category is right. The row leaves the list.
4. If the category is wrong or there is **No suggestion**, select the
   transaction, choose the category in its details, and select **Accept**.

![The To classify list: some rows propose a category and say where it comes from, others read No suggestion; each has its buttons](../screenshots/transactions/to-classify-desktop.png)

The app proposes a category when it can, and says where the proposal comes from:

| It says                         | Because                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------ |
| **From a rule**                 | One of your [rules](./rules.md) matches                                                          |
| **From your history**           | You filed the same label there the only time you met it, or at least two of the last three times |
| **Similar to labels you filed** | The label is close to others you filed. Check it before you accept                               |

- **Accept** files one transaction. **Ignore** hides it until you reload the
  page.
- **Rule** opens a new [rule](./rules.md#write-a-rule) with this label already
  filled in, so that the next ones are filed on import.
- **Accept all** files every proposal the page shows, except the similar ones.
  **Undo**, in the message that follows, restores the previous categories.

Split transactions never appear there. A split transaction has already
been given its categories, so it is not waiting for one.

### Classify one at a time

**Focus mode** shows the same transactions one by one, which is quicker on a
phone or after a large import.

1. In the **Transactions to classify** band, select **Focus mode**. On a phone,
   first select the line that says how many are waiting. The counter says where you are,
   such as `3 / 7`.
2. Check the category under **Suggestion**, and choose another one if it is wrong.
3. Select **Accept**. The next transaction opens.
4. To leave, select the × at the top. What you accepted is already saved.

![Focus mode: one transaction, the category proposed for it, and the Accept, Ignore, Create a rule, Previous and Skip buttons](../screenshots/transactions/focus-mode-desktop.png)

| To do this                                                                     | Select            | Key   | On a phone  |
| ------------------------------------------------------------------------------ | ----------------- | ----- | ----------- |
| File the transaction                                                           | **Accept**        | Enter | Swipe right |
| Hide it until you reload the page                                              | **Ignore**        | I     | Swipe left  |
| File it, and create a rule from its label. The others that match are filed too | **Create a rule** | R     |             |
| Go to the next one without deciding                                            | **Skip**          | →     |             |
| Go back to the one before                                                      | **Previous**      | ←     |             |
| Leave                                                                          | ×                 | Esc   |             |

## Change several transactions at once

To file or tag several transactions in one go, follow these steps:

1. Above the list, select **Select**. A round check comes beside each
   transaction. If you have [filtered the list](#filters) first, only the results are there.
2. Select each transaction you want. The bar above the list counts them and adds
   up their amounts, one total per currency. Past two currencies, it only counts.
3. Select **Categorize**, then the category. Or select **Tag**, type
   a name, and then select **Apply**. On a phone, both buttons are at the bottom of the screen.

![The Transactions screen with three transactions ticked: the bar above the list says how many and how much, with the buttons Categorize and Tag](../screenshots/transactions/select-desktop.png)

On a phone, the same screen looks like this:

![Three transactions ticked on a phone, with Categorize and Tag at the bottom of the screen](../screenshots/transactions/select-mobile.png)

A message says how many transactions changed. To put them all back, select **Undo**:
each one gets its own former category.

You can also start from a transaction, without **Select**:

| On                       | Do this                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| A phone or a tablet      | Hold a transaction, or tap its round on a phone.                                              |
| A computer               | Hold Ctrl (⌘ on a Mac) and click each transaction.                                            |
| A computer, for a series | After a first one, hold Shift and click the last: all those in between on the page are taken. |

- To take every result, whatever the page, use **Select all**, which says how many
  there are. On a computer, the check beside the titles takes the page alone.
- 250 transactions at most change at once. Past that, the bar says so. Filter the
  list to have fewer.
- Your checks stay when you turn the page. They go when you change a filter. On a
  computer you can also change the order; on a phone, choose it first.
- A [split transaction](./split-transactions.md) keeps the categories of its parts. The message
  counts the ones left as they were.
- **Undo** leaves a transaction that you moved to another category or split since. It goes away when
  you change a filter.
- To leave without changing anything, press Escape or select the ×.

## Editing a transaction

To change the category of a transaction, follow these steps:

1. On **Transactions**, select the transaction. Its details open.
2. In **Manual category**, choose a category. To file it under a new one,
   [create the category](./categories.md#create-one) first.
3. Select **Save**.

![The Transactions screen with a transaction open: its details on the right, with Manual category and the link to split it](../screenshots/transactions/detail-desktop.png)

The details hold:

- **Manual category**: a category you set by hand is never overwritten later by an
  import or by a rule. To give it up, select **Reset** beside it. The app can then offer to
  [make a rule of it](./rules.md#let-the-app-write-the-rule).
- **Manual nature**: how this money behaves. Actual spending, income, transfer,
  investment, refund, fees, or unclassified. Most of the time this follows
  the category and you can leave it alone. Setting it here overrides that
  for this transaction, and it keeps overriding it for every part if you
  later split it.
- **Tags**: see [tags](./tags.md).
- **Note**: see [write a note](#write-a-note).
- **Receipts**: see [receipts](./receipts.md).
- **Split across several categories**: see
  [splitting a transaction](./split-transactions.md), and the
  [rules and limits](../reference/split-transactions.md). It is not
  offered on a transaction that has no category yet, because a split needs
  a category to fall back to.
- **Bank details**: the account, and what else the bank's file said about it. **Text from
  the bank** is what it wrote beside the label, with account and card numbers shortened.
- **Traceability**: the import that brought it in, and when it was created and
  last changed. Select the name of the import to see everything it added.

## Delete a transaction

1. Select the transaction to open its details.
2. Select **Delete**.
3. Check the amount in the window, then select **Delete** again. There is no undo.

Its note and its [receipts](./receipts.md) go with it. If you checked this period
against a statement, the button is **Unlock and delete**: see
[delete a transaction you already checked](./account.md#delete-a-transaction-you-already-checked).

To remove everything a file brought in, [delete the import](./imports.md#undo-an-import) instead.

## Write a note

To write, change, or remove the note of a transaction, follow these steps:

1. Select the transaction to open its details.
2. Under **Note**, type up to 500 characters. To remove the note, empty the field.
3. Select **Save**.

![The Note field of the details, with a note typed and the Save button under it](../screenshots/transactions/note-desktop.png)

You can also add a note when you
[add a transaction by hand](./dashboard.md): select **Add a note** in the form.

A note stays when the bank sends the transaction again or when you import the same
file again. The text from the bank is kept apart, under **Bank details**. If you
delete the transaction or its import, its note goes with it.

The search doesn't look in notes. The Excel, QIF, and JSON exports and the backup
include them.

## Linking a transfer between your accounts

When you move money from one of your accounts to another, it shows up
twice: once leaving the first account and once arriving in the second.
When the app finds two such transactions with the same amount, a few days
apart, it lists them at the top of the screen under **transfers between
your accounts**. The three most recent are there. To see the others, select
**See all**. On a phone, first select the line that says how many are waiting,
such as **5 transfers to link**.

If the two accounts use different currencies, the amounts need to match
within 5% at that day's exchange rate, to allow for bank fees. The line
then shows both amounts and the exchange rate they imply.

![The transfers band: one line from Current account to Savings book, with its dates, its amount and a Link button](../screenshots/transactions/transfers-desktop.png)

To link one pair, follow these steps:

1. Check the two accounts, the dates and the amount on the line.
2. Select **Link** on that line.

![The page of every proposed transfer: one line per pair, with its dates, its two accounts, its amount and a Link button](../screenshots/transactions/transfers-page-desktop.png)

To link several lines at once, select **See all**, then the button above the
list. It links the lines of the page you're on, and says how many. When there
are two or three transfers in all, **Link all** is under them. To take a link back right away, select **Undo** in the message
that appears.

A linked transaction shows **Linked to** and the other account in the
list. To remove a link later, open either transaction and select
**Unlink** under **Linked transaction**.

Nothing is linked unless you select it. When one transaction matches
several others, the app proposes none of them, and says how many it left
out because their match is not certain.

Once linked, the two transactions count as neither income nor spending in
the income, expense and balance figures on the dashboard and in reports.
Budgets, upcoming bills, the projected balance and the totals at the top of
this page still count them. Linking changes no nature.

When the other side cannot be linked, for example because it is in an
account you do not track, set the transaction's nature to **Transfer** in
its details. It then leaves the same figures.

## Tagging many at once

Filter the list down first, then use **Tag the N results** under the
filter bar. The full flow, the limits and what to do when it refuses are
on the [tags](./tags.md) page.

## Export

The download arrow at the top of the screen exports what you are currently
looking at. A window says how many transactions leave and names every filter
in force, the search included, so filter first if you want a subset.

To pick a period and an account instead of filtering the list, go to
**Settings** > **Data** > **Export**.

If an export is refused, the window stays open with your choices and says why.
A member can make [30 exports in 15 minutes](../configuration.md#how-many-exports-one-member-can-make)
unless whoever runs the server changed it.

| Format | Use it to                                                |
| ------ | -------------------------------------------------------- |
| Excel  | Read, sort and add up your transactions in a spreadsheet |
| PDF    | Print them, or send them to someone                      |
| CSV    | Open them in another app, or import them again           |
| OFX    | Move them to another budgeting or accounting app         |
| QIF    | Move them to older software that doesn't read OFX        |
| JSON   | Read them with a script or a program                     |

OFX, QIF and JSON are under **Other formats**. The window remembers the last format
you used.

Excel, PDF and CSV have one line per category the money went to. For an ordinary
transaction that is one line. For a split transaction it is one line per
part, so the per-category totals in your spreadsheet match the ones in
the app. [OFX and QIF](#the-ofx-and-qif-files), and [JSON](#the-json-file), keep
every transaction whole.

![The Export window with Other formats unfolded: OFX is chosen, and a line under the formats says what the file leaves out](../screenshots/transactions/export-formats-desktop.png)

### Add the receipts

If the transactions you export have [receipts](./receipts.md), the window shows
**With receipts**, how many there are and how much they weigh. Tick it to get one ZIP that holds:

- the file in the format you chose
- a **Receipts** folder, with each file named after the day and the label of its
  transaction, such as `2026-10-03 Pharmacy.pdf`
- **Receipts.xlsx**, a list that says which file belongs to which transaction

![The Export window with With receipts ticked: the number of receipts and the size of the ZIP on one line, and Photo format set to Original under it](../screenshots/transactions/export-receipts-desktop.png)

**Photo format** says how the photos leave:

| Choice       | What you get                                          |
| ------------ | ----------------------------------------------------- |
| **Original** | Each photo in the format it is stored in              |
| **JPEG**     | Every photo as a JPEG, which any program opens        |
| **WebP**     | Every photo as a WebP, which is lighter than the JPEG |

Your browser converts the photos after the download, so an export with many of
them takes longer, and a photo over 16 megapixels comes out smaller. PDF files and
HEIC photos stay as they are. The app remembers your choice in this browser, and
the receipts it stores don't change.

To gather the papers for a tax return or an accountant:

1. [Tag](./tags.md) the transactions during the year.
2. Filter the list on that tag.
3. Select the download arrow, tick **With receipts**, then select **Export**.

One export takes up to 1 GB of receipts. For more, shorten the period, or make a
[backup](./backup-restore.md), which holds all of them. The window counts
the receipts whose file is on the server. Another one, for example after a restore
you didn't finish, is in the list as **File missing**.

The receipts are those of the transactions the list shows, also when a category
filter leaves only a part of one in the file. **Receipts.xlsx** gives the amount of
the whole transaction. Card and account numbers in a label are masked there and in
the names of the files.

You can't import this ZIP again: a backup is the file made for that.

### The Excel file

The titles are in your language, dates are dates and amounts are numbers, so
sorting and sums work as they are. The titles stay in view and carry a filter.

| Column       | Holds                                                               |
| ------------ | ------------------------------------------------------------------- |
| **Date**     | The day of the transaction                                          |
| **Label**    | The bank's label                                                    |
| **Category** | The category this line's money went to                              |
| **Amount**   | This line's amount, negative for expenses                           |
| **Currency** | A three-letter code such as `EUR`. Add up one currency at a time    |
| **Nature**   | What the money was for: income, actual spending, transfer and so on |
| **Account**  | The account of the transaction                                      |
| **Tags**     | Its tags, separated by commas                                       |
| **Notes**    | The note of the part, your note, then the text from the bank        |
| **Part**     | `1/2` and `2/2` for a split transaction, otherwise empty            |

A file holds up to 50,000 transactions. For more, shorten the period or choose
CSV. Links between transfers are not in the file.

A text that starts with `=`, `+`, `-` or `@` gets a single quote in front of it,
so that no spreadsheet runs it as a formula.

You can't import this file again: BudgetPilot recognises its titles and refuses
it, because most transactions would come in twice. Don't import a copy whose
titles you changed.

### The PDF file

The first page says which period and filters the file covers, then shows the same
**Expenses** and **Income** as the screen. When there are several categories,
**By category** splits those two totals, with a bar that compares each expense
with the largest one. Transfers that you linked, or that you
marked as transfers, have a line of their own there, because the screen counts
them too.

The transactions follow, newest first, each in the currency of its account. A
part of a split transaction carries its number after the category, such as
`(1/2)`. The **Account** column appears when the transactions come from more than
one account.

Screen readers can read the file: its titles and tables are marked as such.

#### Changing how it looks

Each part of the page is yours to choose, one section at a time. A preview
follows each choice, and each choice is saved at once.

1. Go to **Settings** > **Data** > **PDF style**, or select **Customize** in the
   export window once **PDF** is chosen.
2. Open a section, and choose:

| Section | What you can change                                                       |
| ------- | ------------------------------------------------------------------------- |
| Font    | One font for the titles and one for the text, or a font of your own       |
| Header  | Its background, black, white or colored, and its pattern                  |
| Color   | The color of the pattern and the bars. The **+** takes any color          |
| Logo    | None, BudgetPilot's or yours, its size, and a white background behind it  |
| Texts   | The title, and the words at the bottom of each page                       |
| Content | The totals, the split by category and its bars, the account, and the date |

![The PDF style page: the choices on the left, and a preview of the first page on the right](../screenshots/transactions/pdf-style-desktop.png)

##### Using your own logo or font

1. In **Logo** or **Font**, select **Uploaded**.
2. Choose the file:
   - for a logo, a PNG, JPEG or SVG image;
   - for a font, a TTF, OTF, WOFF or WOFF2 file. Choose the files of a
     family at once, and the regular and the bold are taken from them.

Your browser reads the file and sends only what the PDF needs from it, and the
server checks that again before it keeps it. A font is refused when its license
setting forbids embedding it in a document, or when it lacks a letter or a digit
the page needs. A character that the font lacks is replaced by a plainer one,
such as `e` for `é`.

**Back to the starting style** removes your choices, your logo and your font. The starting
style is BudgetPilot's own, unless an administrator
[chose another one for everyone](./admin.md#choosing-the-pdf-style-everyone-starts-from).

Your style, your logo and your font are in your [backup](./backup-restore.md).

A file holds up to 10,000 lines. For more, shorten the period or choose Excel.
Tags, notes and links between transfers are not in its list.

Card numbers and long references in a label are shortened, as in the details of a
transaction. The Excel and CSV files keep them whole.

The file can print the Latin letters of European languages, accents included.
Other characters, such as emoji or Chinese, are replaced with `?`, and the first
page says so.

### The OFX and QIF files

Both are made for other apps. Choose OFX when the other app reads it: it says the
currency, and gives each transaction an identifier, so an app that uses it does not add
the same transaction twice when you export again. Restoring a backup changes the
identifiers.

|                     | OFX                        | QIF                                       |
| ------------------- | -------------------------- | ----------------------------------------- |
| Date, label, amount | Yes                        | Yes                                       |
| Currency            | Yes                        | No, choose it in the other app            |
| Category            | No                         | Yes                                       |
| Parts of a split    | No                         | Yes, with their notes                     |
| Note                | No                         | Yours, then the bank's, numbers shortened |
| Tags and natures    | No                         | No                                        |
| Balance             | The last one the app knows | No                                        |

**One file per account.** These formats describe one bank account at a time.
With several accounts, the download is a ZIP with one file for each, named after
the account. Transactions in another currency than their account's get a file of
their own.

**Transactions stay whole.** When you filter on a category, a split transaction
that has one part in it leaves with all its parts, because the bank moved the
money once. The total can then differ from the list, and the window says so.

To bring the files into another app:

1. In BudgetPilot, choose **OFX**, or **QIF**, then **Export**.
2. If you got a ZIP, extract it.
3. In the other app, create the account if it doesn't exist, with the same
   currency.
4. Import the file into that account.

A QIF file can't say in which order its dates are written. Yours has the day first
if the app is in French, and the month first if it is in English. If the other app
asks, answer that.

Some apps insist on a balance in an OFX file. BudgetPilot writes the last one your
bank or you gave, and leaves it out when there is none rather than making one up.
If an app refuses the file for that, [check a statement](./account.md#check-a-statement-against-your-transactions) of the
account and export again, or use QIF.

To import into BudgetPilot again, use the CSV file. OFX and QIF are made for other
apps: BudgetPilot doesn't recognise every transaction in them, such as one you
added by hand, one your bank sent through a connection or, in a QIF file, one with
a note, and would add it a second time.

### The JSON file

This file is made for scripts. It gives each transaction the same fields as the
[API](./api-access.md), so the part of a script that reads a transaction works for
both. You don't need an access token to export it.

| Field          | Holds                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------ |
| `schema`       | `budgetpilot-transactions/v1`, the name of this layout                                           |
| `exportedAt`   | When you exported it, in UTC                                                                     |
| `accounts`     | The accounts of these transactions, as in [`/api/v1/accounts`](../reference/api.md)              |
| `transactions` | The transactions, newest first, as in [`/api/v1/transactions`](../reference/api.md)              |
| `notes`        | The notes of these transactions and of their parts, as in [`/api/v1/notes`](../reference/api.md) |

The `id` of an account is the `accountId` of its transactions, and the `id` of a
transaction is the `transactionId` of its note.

- **Amounts are text**, such as `"-12.50"`, so that no digit is lost. Expenses are
  negative.
- **Transactions stay whole.** When you filter on a category, a split transaction
  that has one part in it leaves with all its parts, under `splits`. The total can
  then differ from the list, and the window says so.
- **Card numbers and long references in the bank's text are shortened**, as in the
  API. Your own notes, in `ownNote`, and the labels are whole.
- **New fields can be added.** Have your script ignore a field it doesn't know.

For example, this command lists the date, the label and the amount of each
transaction. It needs [jq](https://jqlang.org/):

```bash
jq -r '.transactions[] | [.date, .label, .amount] | @tsv' budgetpilot-transactions-2026-10-31.json
```

This file isn't a backup: BudgetPilot can't restore it or import it. To keep a copy
of your data, make a [backup](./backup-restore.md).

### The CSV file

The columns:

| Column             | Holds                                                                              |
| ------------------ | ---------------------------------------------------------------------------------- |
| `date`             | `YYYY-MM-DD`                                                                       |
| `libelle`          | The label                                                                          |
| `categorie`        | The category this line's money went to                                             |
| `montant`          | This line's amount, negative for expenses                                          |
| `type`             | `income` or `expense`                                                              |
| `nature`           | `spending`, `income`, `transfer`, `investment`, `refund`, `fee` or `uncategorized` |
| `source_bancaire`  | Where the transaction came from                                                    |
| `montant_total`    | The whole transaction's amount                                                     |
| `part`             | `1/1` for an ordinary transaction, `1/2` and `2/2` for a split one                 |
| `categorie_parent` | The category the transaction falls back to                                         |
| `compte`           | The account the rows came from, when they all came from one; otherwise empty       |
| `devise`           | The line's currency, as a three-letter code such as `EUR` or `JPY`                 |
| `nature_ligne`     | The nature you set on the transaction itself, empty when it comes from a category  |

Each amount is written in the currency of its account, with that currency's
number of decimals. When `compte` names an account, a re-import lands the rows
back on that account.

Amounts that start with a minus are prefixed with a single quote, so a
spreadsheet does not read them as a formula. The import understands that
and strips it back off.

This file re-imports into BudgetPilot as it left, including splits, as long
as its lines are in one currency. The import screen recognises it by its
columns and reads it as the **In-house format**; there is nothing to choose.
If the file mixes currencies, the import keeps the lines in the account's
currency and lists the others without adding them. Files exported by older
versions, with seven, ten, eleven or twelve columns, still import too.

On re-import, a transaction's own nature is read from `nature_ligne`. The
`nature` column is there for reading in a spreadsheet: to change a nature
before re-importing, edit `nature_ligne`.

Re-importing an export into the same instance adds nothing you still have. A
line whose date, label or amount you changed in the file is a new transaction. To keep a copy you can restore, use **Settings** >
**Data** > **Backup and restore**. To move data between instances, export from
one and import into the other.

Tags, notes and links between transfers are not in the file.

## Pages that are not here

- Rules that categorize automatically on import: **Rules**.
- Where money went over a period, with charts: **Reports**.
- What is due soon: **Upcoming bills**.
- Importing a file: **Imports**. See [importing a statement](./imports.md).
- Managing the category list: **Categories**. See
  [categories](./categories.md).
