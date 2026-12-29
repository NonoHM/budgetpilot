# Transactions screenshots

Captured with:

```bash
BASE_URL=http://localhost:4175 node scripts/doc-screenshots.mjs transactions
```

against an instance seeded by `scripts/demo-screenshots.mjs`.

## The arrangement they need

The group makes it through the app's own screens, once per instance:

- a current account and a savings account, each from an imported statement, with
  a 200.00 transfer between them, which is what the transfers band shows;
- two older `GREENGROCER MARTIN` lines filed by hand, so the third is proposed
  **From your history**;
- one rule created after the import, so another line is proposed **From a rule**.

The labels are ones no shipped rule knows. A rule added for one of them files the
line on import, and the `to-classify` shot then fails instead of showing a screen
with nothing to explain.

The group also takes three images other pages embed, because they need the same
two accounts: `imports/choose-account-desktop.png`,
`account/check-statement-desktop.png` and `rules/offer-desktop.png`. The last one
files the transaction the first shots show as waiting, so it comes last.

The statements add to the figures of every other page: the group runs after them.

## Language

English, with the browser locale pinned as well as the app's. See
[the screenshots README](../README.md).
