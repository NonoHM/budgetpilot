# Split transaction screenshots

## Naming

`<state>-<viewport>.png`

- `<state>` is what the screen is showing, in kebab-case, named after the
  reader's question rather than the component: `filtered-row`, not
  `TransactionRow`.
- `<viewport>` is `desktop` (1920 x 1080) or `mobile` (393 x 852).

A state with no mobile file is one where the mobile view does not differ
meaningfully, not one that was forgotten.

## How these were taken

Captured with:

```bash
BASE_URL=http://localhost:4175 node scripts/doc-screenshots.mjs split split-saved
```

against an instance seeded by `scripts/demo-screenshots.mjs`, in English.

The `split` group adds one payment through the dashboard's Add form when it is
missing: SUPERMARKET, -80.00, Groceries, dated yesterday (today on the 1st of
a month). Its three shots are of the payment before it is split: the entry
point, the editor with 50.00 on Groceries and 30.00 left to allocate, and the
editor fully allocated with 30.00 on Shopping. None of them saves.

The `split-saved` group saves that split through the editor (50.00 Groceries,
30.00 Shopping), then captures the saved state, the editor over-allocated by
10.00 (part 2 raised to 40.00, not saved), the removal staged (not saved), the
sheet on a phone, and the list filtered on Shopping and Split, where the row
reads -€30.00 of -€80.00.

The two groups exclude each other, so run `split` first. A run that names no
group takes them in that order, after every group that photographs this
month's figures, since the payment adds to them. A second run needs a fresh
instance: once saved, the payment no longer offers the entry point.
