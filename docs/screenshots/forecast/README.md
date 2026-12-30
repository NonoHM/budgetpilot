# Cash-flow forecast screenshots

`reports-projection-desktop.png` comes from the documented fixture:

```bash
BASE_URL=http://localhost:4175 node scripts/doc-screenshots.mjs forecast
```

## The card and its two empty states are from a second member

None is reachable from the documented fixture, which has three healthy flows
by design and four months of history, too few for a range. The
`forecast-not-enough`, `forecast-dormant` and `forecast-range` groups capture
them as a second member, `lea.petit@example.invalid`, who joins
through an invitation the administrator issues and imports three generic CSV
files through the import screen:

| Image                          | Group                 | What the member has                                                      |
| ------------------------------ | --------------------- | ------------------------------------------------------------------------ |
| `empty-not-enough-desktop.png` | `forecast-not-enough` | Three one-off payments this month and no recurring flow                  |
| `empty-dormant-desktop.png`    | `forecast-dormant`    | The same, plus three monthly flows that ran 8, 7 and 6 months ago        |
| `card-desktop.png`             | `forecast-range`      | The same, plus sixteen months of steady movements and a checking account |

```bash
BASE_URL=http://localhost:4175 node scripts/doc-screenshots.mjs forecast-not-enough forecast-dormant forecast-range
```

The order matters and was measured, not assumed: with any stale flow left
the card reads **Dormant**, so dormancy is decided before the count is.
**Not enough recurring flows** appears only once no detected flow remains at
all, so it is captured before the stale file is imported. The range comes
last, since its flows end both empty states. Take it before the last week of a
month: on the last day the card has nothing left to forecast.

The one-off payments are there so the dashboard renders its normal layout
rather than its onboarding empty state, which is a different screen.

## Language

English, with the browser locale pinned as well as the app's. See
[the screenshots README](../README.md).
