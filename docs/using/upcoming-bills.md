# Upcoming bills

For every member. **Upcoming** in the navigation lists what is due, month by
month. Most rows build themselves from repeating payments the app finds in your
own transactions; you can also add a recurring payment yourself.

![The upcoming bills page: a month navigator, an Upcoming section and a Settled this month section, each row naming the flow, its rhythm, its expected date, its amount and its status](../screenshots/upcoming-bills/overview-desktop.png)

## Read a row

Each row is one expected payment:

- **The name.** A badge appears only when something is unusual: `Likely` or
  `Uncertain` when the rhythm is not confirmed yet, `Added by you` for a
  recurring payment you declared. A confirmed flow wears no badge.
- **The rhythm, in words**: "Direct debit · on the 12 of each month", or
  "every 2 weeks", with the category it lands in.
- **The expected date**, and how far off it is.
- **The amount**, marked `fixed` when it has not been varying.
- **The status**: `Upcoming`, `Overdue`, or `Paid` and `Received` once
  settled.

The page splits into **Overdue**, **Upcoming** and **Settled this month**, each
with its own count, so what is still ahead of you is never mixed with what is
done. A future month splits into **Within 7 days** and **Later in** that
month.

## The total in the header

The line under the title gives the number of flows and **what is still to
pay this calendar month**.

`Uncertain` flows are **excluded from that total**, and each such row says so
under its amount. The reasoning is that a total you cannot rely on is worse
than a smaller one you can, so the app only counts what it is sure about,
and still shows you the rest.

This is a **calendar month** figure. The dashboard's Upcoming bills card
shows a **rolling 30 days**, and the cash-flow forecast runs to the end of
the month. Three windows, three questions. When two of them agree it is
because the bills happen to fall inside both.

## Other months

The arrows either side of the month name move back and forth, and the
address bar carries the month, so a particular month can be bookmarked. A
badge marks the current one.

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

## Correct what the app got wrong

Each detected row, and each declared row with a linked payment, has a **Mark
paid** shortcut, and its **⋯** menu holds every action.

![The row menu: Mark as paid, Ignore this occurrence, View linked transactions, Stop detecting this flow](../screenshots/upcoming-bills/row-actions-desktop.png)

| Action                       | Use it when                                          |
| ---------------------------- | ---------------------------------------------------- |
| **Mark as paid**             | It has gone out but not appeared in your account yet |
| **Ignore this occurrence**   | This one month is not happening. The flow stays      |
| **View linked transactions** | You want to see what the app based this on           |
| **Stop detecting this flow** | It is not a bill at all, or it has ended for good    |

On a row you declared, the last action reads **Delete this recurring payment**.

**Ignore this occurrence** and **Stop detecting this flow** are the pair to
keep straight: the first is about one month, the second is about the flow
for good.

**View linked transactions** is the one to reach for first when a row looks
wrong. It shows the payments the app grouped together, which is usually
enough to see why it guessed what it guessed.

## Nothing here?

A flow needs **at least three occurrences** before it is confirmed. A
subscription you started last month is not missing, it is not confirmed yet.

## On a phone

![The upcoming bills page on a phone: the month, then one card per flow, those to come first and those settled below](../screenshots/upcoming-bills/overview-mobile.png)

---

For what the badges mean exactly and what counts towards the total, see the
[upcoming bills reference](../reference/upcoming-bills.md).
