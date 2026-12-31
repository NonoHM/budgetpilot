# Upcoming bills

For every member. **Upcoming** in the navigation lists what is due, month by
month. Most rows build themselves from repeating payments the app finds in your
own transactions; you can also add a recurring payment yourself.

![The upcoming bills page: a card with what is still to pay this month, the next payment and a line of the month with a bar per payment day, then the payments grouped by how soon they fall, each group with its subtotal](../screenshots/upcoming-bills/overview-desktop.png)

## Read a row

Each row is one expected payment:

- **The name.** A badge appears only when something is unusual: `Likely` or
  `Uncertain` when the rhythm is not confirmed yet, `Added by you` for a
  recurring payment you declared. A confirmed flow wears no badge.
- **The category and the rhythm, in words**: "Housing · on the 12 of each
  month", or "every 2 weeks". A phone shows the date and the category.
- **The expected date**, and how far off it is when it is within 7 days or
  late.
- **The amount**, shown as a range with its average when it varies.

The page splits into **Overdue**, **Within 7 days**, **Later in** the month,
**Estimated date passed** and **Settled this month**. **Estimated date passed**
holds the `Uncertain` payments whose day went by with nothing found. Each group shows its count and what it takes out of
your account; money coming in is not in that subtotal.

## The total at the top

The card leads with **what is still to pay this calendar month**, overdue
payments included. Beside it are the next payment and what is still to
receive. On a past month it shows what was paid, on a future one what is
expected.

Under them, a line runs from the 1st to the last day of the month. Each bar
is a day with a payment, taller when more money moves: amber is late, grey is
settled, green is money coming in. The thin line marks today.

To see what a bar holds, point at it, or tap it or drag a finger along the
line on a phone. A card shows the day, its payments and their amounts. With the
keyboard, press **Tab** to reach the line, the arrow keys to change day and
**Esc** to close the card.

`Uncertain` flows are **excluded from that total**, and each such row says so
under its amount. The reasoning is that a total you cannot rely on is worse
than a smaller one you can, so the app only counts what it is sure about,
and still shows you the rest.

This is a **calendar month** figure. The dashboard's Upcoming bills card
shows a **rolling 30 days**, or the 7 or 90 you choose there, and the cash-flow forecast runs to the end of
the month. Three windows, three questions. When two of them agree it is
because the bills happen to fall inside both.

## Other months

The arrows either side of the month name move back and forth, and the
address bar carries the month, so a particular month can be bookmarked. A
badge marks the current one, and **Back to this month** returns to it.

## Add a recurring payment

Rent, a subscription or a salary that the app has not found yet can be
declared by hand.

1. Press **Add recurring payment**.
2. Enter a **Label**, such as `Rent`, and the **Amount**, without a sign.
3. Choose the **Type** (**Expense** or **Income**) and the **Cadence**
   (**Monthly**, **Weekly**, **Biweekly**, **Quarterly** or **Yearly**).
4. Enter the **Next date** it is due.
5. Press **Save**.

![The Add recurring payment dialog, with Label, Amount, Type, Cadence and Next date fields](../screenshots/upcoming-bills/recurring-payment-desktop.png)

The row appears with the badge `Added by you`. It never creates a transaction:
when you import the real payment, the row is **marked paid** on its own. An
imported payment matches when it falls within a few days of the due date and
its label contains the words of your label. Failing that, an amount within
7.5% of yours matches too, unless that payment already belongs to another
recurring flow. Give the payment a label of at least three letters that your
bank also prints, such as `Netflix`, and it links whatever its amount.

The app refuses a payment you already declared with the same label, amount,
type, cadence and date. If you do have two, such as two identical parking
spaces, give each its own label.

Until a payment is linked, the row offers only **Delete**, which removes the
declared payment. Your transactions are not changed.

## Yearly expenses

Insurance, a club fee or a yearly subscription comes up too rarely to be
detected like a monthly bill. Once your history holds two payments a year
apart, the current month shows **yearly expenses found** above the list.

1. Press **Review**.
2. Untick what is not a yearly expense.
3. Press **Add**.

![The Yearly expenses dialog: one row per expense with its name, its expected date, its amount and a check, and an Add button that counts the ones kept](../screenshots/upcoming-bills/yearly-expenses-desktop.png)

Each one you keep becomes a recurring payment `Added by you`, counted in the
month it is due and in the cash-flow forecast. Nothing is counted before you
press **Add**.

An unticked expense is no longer detected, at any rhythm. To change your mind, open
**Detection turned off** at the bottom of the page and press **Restore**. It shows
three names at first, and **See all** shows the others.

Below the list, **Yearly expenses** then shows what they cost **a month**: the
amount to set aside so the money is there when they fall due. Open it to see
each expense and its next date.

An expense missing from the list? Its price rose by more than 15%, its date
moved by more than five days, it is already late this year, or the same name also appears on other payments.
Add it by hand with **Add recurring payment** and the **Yearly** cadence.

## Correct what the app got wrong

On a computer, each detected row, and each declared row with a linked payment, has
a **Mark paid** shortcut, and its **⋯** menu holds every action. On a phone, tap the
row to open the same actions.

![The row menu: Mark as paid, Ignore this occurrence, View linked transactions, Stop detecting this flow](../screenshots/upcoming-bills/row-actions-desktop.png)

| Action                       | Use it when                                          |
| ---------------------------- | ---------------------------------------------------- |
| **Mark as paid**             | It has gone out but not appeared in your account yet |
| **Ignore this occurrence**   | This one month is not happening. The flow stays      |
| **View linked transactions** | You want to see what the app based this on           |
| **Stop detecting this flow** | It is not a bill at all, or it has ended for good    |

![The same actions on a phone, in a sheet that opens from the bottom after a tap on the row](../screenshots/upcoming-bills/row-actions-mobile.png)

On a row you declared, the last action reads **Delete this recurring payment**.

Marked the wrong payment as paid? Find it under **Settled this month** and press
**Mark unpaid**. On an ignored one, press **Restore**.

**Ignore this occurrence** and **Stop detecting this flow** are the pair to
keep straight: the first is about one month, the second is about the flow
for good.

**View linked transactions** is the one to reach for first when a row looks
wrong. It shows the payments the app grouped together, which is usually
enough to see why it guessed what it guessed.

To cancel an action right away, select **Undo** in the message that appears. Deleting a recurring payment has no **Undo**.

A payment you declared can't be edited on this page. To change its amount or its date, delete it,
then add it again.

## Nothing here?

A flow needs **at least three occurrences** before it is confirmed. A
subscription you started last month is not missing, it is not confirmed yet.

## On a phone

![The upcoming bills page on a phone: the month, the headline card, then the payments grouped by how soon they fall](../screenshots/upcoming-bills/overview-mobile.png)

---

For what the badges mean exactly and what counts towards the total, see the
[upcoming bills reference](../reference/upcoming-bills.md).
