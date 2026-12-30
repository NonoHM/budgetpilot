# Savings goals: tracking modes and pace

How goals track progress and derive their pace. For the steps, see
[savings goals](../using/savings-goals.md).

## Where they are

On the **Net worth** page, between the net worth chart and the accounts. Up
to **two** appear on the dashboard, which grows a **See all** link when there
are more.

| Where    | Create a goal with                                 |
| -------- | -------------------------------------------------- |
| Computer | **New goal**, beside the **Savings goals** heading |
| Phone    | The round **+** button named **New savings goal**  |

## The two tracking modes

| Mode                     | Progress comes from             | Progress history |
| ------------------------ | ------------------------------- | ---------------- |
| **Manual**               | An amount you type and maintain | none             |
| **Linked to an account** | A net worth account's balance   | the account's    |

A manual goal's detail states _"No history for a manually tracked goal"_
rather than drawing an empty chart, which is the honest version of the same
fact.

A linked goal names the account it follows, and its progress moves when the
account's balance is updated. Nothing about the goal needs editing again.

Only a **linkable** net worth account can be chosen: a checking, savings or
investment account in the same currency as the goal. The picker offers those
and refuses anything else.

If the linked account is deleted, the goal keeps the last amount it read and
says _The linked account was removed; amount frozen at its last known value._

If the linked account becomes a debt, a property or another asset, the goal keeps
the last balance the account had before the change and names the account: _{account}
changed type; amount frozen at its last known value._ The goal follows the
account again when its type is set back.

## Currency

A goal is created in your **base currency** and keeps that currency. If you
change your base currency later, existing goals stay in the old one, and a
linked goal reads progress only from an account in its own currency. See the
[currencies reference](./currencies.md).

## Fields

| Field         | Required | Notes                                 |
| ------------- | -------- | ------------------------------------- |
| Goal name     | yes      |                                       |
| Target amount | yes      |                                       |
| Tracking      | yes      | Manual, or linked to an account       |
| Already saved | no       | Manual mode only, the starting figure |
| Deadline      | no       | Behind **+ Add a deadline**           |

## Pace

A goal **with a deadline** shows the monthly amount needed to reach the
target on time, alongside the deadline and the months remaining.

On the instance these figures come from: €200.00 remaining against a
30 June 2027 deadline, 11 months out, gives **€18.80 / month**.

A goal without a deadline shows no pace, because there is nothing to divide
by.

## Status

Each goal carries one of three statuses: **In progress**, **Behind** or
**Reached**. When a goal reaches its target, a banner says
_Goal “{name}” reached!_

## Deleting

Removes the goal only. No account, balance or transaction is affected, and a
linked goal's account is untouched.

## Related

- [Net worth](./net-worth.md), where goals live and where a linked goal's
  account is maintained.
- [The dashboard](./dashboard.md), whose savings-goals card shows two.
