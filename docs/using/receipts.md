# Receipts

Keep the receipt, the invoice or the warranty with the transaction it
belongs to.

Labels below are the English ones. If you read the app in French you will
see the French wording in the same places.

## Attach a receipt

1. Open **Transactions** and select a transaction.
2. In its details, go to **Receipts**.
3. Add the file:
   - On a computer, drop the file anywhere in that section, or select
     **Add a receipt** to choose one or more files.
   - On a phone, select **Photo** to take one, or **File** to choose
     one.

On a computer, the section looks like this:

![The Receipts section of a transaction, with one button that also takes a dropped file](../screenshots/receipts/section-desktop.png)

On a phone, it has two buttons:

![The details of a transaction on a phone, with the Photo and File buttons under Receipts](../screenshots/receipts/add-mobile.png)

The file is attached at once: there is nothing to save. A paperclip marks the
transaction in the list.

![A transaction with a receipt attached: the file under Receipts, and a paperclip on its row in the list](../screenshots/receipts/attached-desktop.png)

| Limit             | Value                                                             |
| ----------------- | ----------------------------------------------------------------- |
| Formats           | JPEG, PNG, WebP, HEIC and PDF                                     |
| Size of a file    | 10 MB, unless whoever runs the server set another                 |
| Per transaction   | 10 receipts                                                       |
| All your receipts | 1 GB, unless whoever runs the server set another, and 5,000 files |

The app reads the content of the file to know its format, so renaming a file
does not make it accepted. A transaction takes the same file only once.

## Keep a receipt before its transaction arrives

Your bank often shows a payment days after you made it. Keep the receipt right
away, and link it later.

1. Open **Receipts**. On a phone, it's under **More**.
2. Add the photo or the file, as on a transaction.

The receipt appears under **Not linked yet**:

![The Receipts page: the button that adds a file, then the receipts that are not linked yet](../screenshots/receipts/waiting-desktop.png)

The newest receipts come first, 50 to a page. With more than 10 of them, a search
box finds a receipt by its file name.

When the transaction is there, link the receipt to it:

1. In **Receipts**, select **Link** beside the receipt. The window lists the
   transactions of the week before and the week after you added it.
2. If yours isn't there, type what the receipt says: the amount, the name, or the
   day (`14/09/2026`, or `14/9`). The window then lists the transactions of
   exactly that amount, with that name, or of that day, whatever their date.
3. Select the transaction.

![The window that links a receipt: its photo, what you typed, and the transactions found](../screenshots/receipts/match-desktop.png)

The receipt is linked at once. **Undo** puts it back. The app reads nothing on
the photo and never links a receipt by itself: when two transactions have the
same amount, it shows both. The transaction doesn't change.

The window shows 10 transactions at most, the closest in date. If yours is
further away, start from the transaction, as below.

If no transaction is found, it may arrive with your next statement. The
receipt stays under **Not linked yet** until then.

To link several receipts to one transaction, start from the transaction:

1. Open **Transactions** and select the transaction.
2. In its details, under **Receipts**, select **Choose a kept receipt**.
3. Select one or more receipts, then select **Link**.

![The window that links receipts, with one of them selected](../screenshots/receipts/link-desktop.png)

A linked receipt leaves the **Receipts** page and stays with its transaction.

## Unlink a receipt

If a receipt is on the wrong transaction, open the transaction and select the
broken link icon beside the receipt. The receipt goes back to the **Receipts**
page with its file, ready to link to another one. **Undo** cancels it.

## Receipts that aren't linked

A receipt that isn't linked counts toward the space your receipts can take. A
[backup](./backup-restore.md#receipts) includes it, but an export of your
transactions doesn't.

## Heavy photos are made lighter

A phone photo often weighs several megabytes. When you attach a JPEG or PNG
photo over 500 kB, your browser makes it lighter before it sends it. The photo
keeps its size in pixels, and its text stays sharp. In Safari it becomes a JPEG,
in most other browsers a WebP. The size limit applies to the lighter photo.

The photo stays as taken when:

- it would hardly get lighter
- it has more than 25 megapixels, or weighs more than 20 MB
- a part of it is transparent
- your browser can't make a faithful copy, for example because it blocks sites
  from reading images

Receipts you attached earlier don't change.

To keep every photo as taken, open **Settings** > **Preferences** and turn off
**Make receipt photos lighter**. The choice applies to the browser you make it
in.

## Look at a receipt, download it, delete it

Select a photo to see it, and select it again to enlarge it, which is what a
long receipt needs. **Download** keeps a copy. A PDF or a HEIC photo, marked
with a down arrow, is downloaded as soon as you select it.

The trash icon beside a receipt deletes it, after a confirmation. There is no
undo.

Deleting a transaction deletes its receipts too. The same goes for deleting an
import, and for deleting your account.

## What happens to your files

- **The place and the camera are removed from photos.** A phone writes where
  and when a photo was taken inside the file. The app removes that before it
  stores the photo.
- **A heavy photo is stored lighter.** The app doesn't keep the original, so
  keep your own copy if you need it, or
  [turn this off](#heavy-photos-are-made-lighter) first.
- **A PDF is kept as you sent it**, with what its author wrote in it, such as
  a name or a program.
- **Only you can open them.** Another member of the same server, administrators
  included, gets the same answer as for a receipt that does not exist. Whoever
  runs the server can read its disk, where the files are not encrypted.
- **They are not scanned for viruses.** A receipt someone else sent you is as
  safe as that person: a PDF is always downloaded, never opened inside the app.

## Send your receipts to someone

[Export your transactions](./transactions.md#add-the-receipts) with **With receipts**
ticked. You get one ZIP with your transactions, their receipts and a list that
links the two.

## Receipts and backups

A [backup](./backup-restore.md) includes your receipts. The file is then a `.zip` instead of
a `.json`: see
[exporting and restoring your data](./backup-restore.md#receipts).
