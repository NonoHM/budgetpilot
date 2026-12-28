# Currency screenshots

Captured with:

```bash
BASE_URL=http://localhost:4175 node scripts/doc-screenshots.mjs currencies
```

against an instance seeded by `scripts/demo-screenshots.mjs`, at 1280 pixels wide
and 393x852, in English.

| Image                              | What it shows                                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| `exchange-rates-desktop.png`       | Settings > Exchange rates: the USD rate in force, the Type a rate form, and an older typed rate |
| `exchange-rates-mobile.png`        | The same screen on a phone                                                                      |
| `base-currency-desktop.png`        | The Preferences tab of Settings, which holds the Base currency field (EUR)                      |
| `new-account-currency-desktop.png` | The Net worth New account dialog with Currency set to USD for an investment account             |

## The arrangement they need

**An account held in a second currency.** The exchange rates screen only
lists currencies in use, so with EUR alone it reads « You only use EUR. No
rate is needed. » The `currencies` group creates `US brokerage`, an
Investment account in USD with a balance of 2,400.00, through the Net worth
New account form when it is missing.

**A USD rate in force.** The app fetches the European Central Bank rates
once a second currency is in use. The group waits a few seconds for one.
When none arrives, which is the case in a container without network access,
it types two USD rates through the Type a rate form: 1.0790 from the first
of last month and 1.0842 from today. The newer one is in force and the
older one is listed under Other rates you typed, so the image shows both
places a typed rate appears. The run log says which case was captured:
`a USD rate is in force` or `no rate fetched, typing two through the form`.
The images in this folder were captured in the second case.

The group runs after every group that photographs net worth figures,
because the USD account adds to them.

## Language

English, with the browser locale pinned as well as the app's. See
[the screenshots README](../README.md).
