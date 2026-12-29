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

| Limit             | Value                                             |
| ----------------- | ------------------------------------------------- |
| Formats           | JPEG, PNG, WebP, HEIC and PDF                     |
| Size of a file    | 10 MB, unless whoever runs the server set another |
| Per transaction   | 10 receipts                                       |
| All your receipts | 1 GB, unless whoever runs the server set another  |

The app reads the content of the file to know its format, so renaming a file
does not make it accepted.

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
  stores the photo. The picture itself is unchanged.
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
