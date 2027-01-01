# Currencies and exchange rates: rules and limits

For members who hold more than one currency, and for anyone checking a
converted figure. For the steps, see
[currencies and exchange rates](../using/currencies.md).

## Currencies

| Item                  | Rule                                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| Accepted currencies   | The 159 ISO 4217 currencies that have a minor unit. Fund codes, metals and test codes are not offered |
| Decimals              | Each currency's ISO 4217 minor unit: 0 for JPY, 2 for EUR, 3 for KWD                                  |
| Default base currency | EUR                                                                                                   |
| Base currency scope   | One per member. Other members of the instance choose their own                                        |
| Account currency      | One per account, chosen when the account is created                                                   |
| Changing the base     | Changes which currency totals are shown in. No stored amount is rewritten                             |

## Largest amounts

The limit is the same number in every currency.

| Amount                                                           | Largest accepted |
| ---------------------------------------------------------------- | ---------------- |
| A transaction, typed or imported from a file                     | 10,000,000,000   |
| A split part, a budget, a recurring payment, an amount in a rule | 10,000,000,000   |
| The large expense alert                                          | 10,000,000,000   |
| A net worth balance, a statement balance, the target of a goal   | 100,000,000,000  |
| The low balance alert                                            | 100,000,000,000  |

## Which rate converts an amount

An amount in another currency is converted on **its own date**, through the euro:
the amount is turned into euros at its currency's rate, then into the base
currency at the base currency's rate. A currency's rate on a date is chosen this
way:

1. Take the latest rate you typed **on or before** that date, and the latest
   European Central Bank rate on or before it. A rate dated after the amount is
   never used.
2. If your rate is as recent as the bank's or more recent, **your rate** applies,
   whatever its age.
3. Otherwise the **bank's rate** applies, if it is at most **7 days** older than
   the amount.
4. Otherwise there is **no rate**: the amount is left out of the total and
   counted in the notice under it. It is never converted at 1 to 1.

The euro itself never needs a rate. The 7-day window covers bank holidays,
when the European Central Bank publishes nothing; a gap longer than that means
the rates stopped arriving.

## The notices under a total

| Notice                                                                     | Meaning                                                                            |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| _≈ {count} items in {currencies} are converted at the rate of their date._ | These amounts are in the total, converted                                          |
| _{count} items in {currencies} are not in these totals._                   | These amounts had no rate for their date, or are budgets in a former base currency |

The notices appear on the dashboard, **Transactions**, **Budgets**,
**Upcoming**, **Reports** and **Net worth**.

## Typed rates

| Item          | Rule                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------- |
| Quoted as     | `1 EUR =` the amount of the other currency                                               |
| Format        | A number above 0, with a dot, or a comma in French, at most 6 decimals, such as `0.8534` |
| Date          | A valid date, today or earlier                                                           |
| Currency      | A currency other than EUR that you already use: the picker offers only those             |
| Same date     | Saving a rate for a currency and date that already has one replaces it                   |
| Limit         | 10,000 rates per member                                                                  |
| Restore limit | A backup holding more than 20,000 rates for one member is refused                        |

## The exchange rates screen

| Line under **Rates in force today**                                              | Cause                                                    |
| -------------------------------------------------------------------------------- | -------------------------------------------------------- |
| _European Central Bank, {date}_                                                  | The bank's rate applies                                  |
| _Your rate from {date}_                                                          | A rate you typed applies                                 |
| _No rate from the European Central Bank yet. Type one below._                    | The rates have not been fetched yet                      |
| _The latest European Central Bank rate is over a week old. Type one below._      | The fetch stopped, or the instance cannot reach the bank |
| _The European Central Bank publishes no rate for this currency. Type one below._ | The bank does not cover this currency                    |
| _No rate. Type one below._                                                       | The automatic rates are turned off on this instance      |

When only EUR is in use, the screen says so and lists nothing.

## What is not converted

| Item               | Behaviour                                                                                                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Imported statement | Never converted. Its lines go into an account in their own currency, or are refused                                                                                                           |
| Synced bank line   | Never converted. A line in a currency the account does not hold is not imported                                                                                                               |
| Budget             | Stored in the base currency. After a base change, **Budgets** lists it under **In another currency** until it is saved again for the same category; the dashboard leaves it out and counts it |
| Stored amounts     | Never rewritten. A converted amount exists only in the figure being shown                                                                                                                     |

## Related

- [Currencies and exchange rates](../using/currencies.md): the steps.
- [Imports](./imports.md#currency): how a statement's currency is read.
- [Configuration, exchange rates](../configuration.md#exchange-rates): turning
  the automatic rates off, and the one host the server contacts.
