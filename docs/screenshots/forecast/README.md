# Cash-flow forecast screenshots

The two working images come from the documented fixture:

```bash
BASE_URL=http://localhost:4175 node scripts/doc-screenshots.mjs forecast
```

## The two empty states are from a second member

Neither is reachable from the documented fixture, which has three healthy
flows by design. The `forecast-not-enough` and `forecast-dormant` groups
capture them as a second member, `lea.petit@example.invalid`, who joins
through an invitation the administrator issues and imports two generic CSV
files through the import screen:

| Image                          | Group                 | What the member has                                               |
| ------------------------------ | --------------------- | ----------------------------------------------------------------- |
| `empty-not-enough-desktop.png` | `forecast-not-enough` | Three one-off payments this month and no recurring flow           |
| `empty-dormant-desktop.png`    | `forecast-dormant`    | The same, plus three monthly flows that ran 8, 7 and 6 months ago |

```bash
BASE_URL=http://localhost:4175 node scripts/doc-screenshots.mjs forecast-not-enough forecast-dormant
```

The order matters and was measured, not assumed: with any stale flow left
the card reads **Dormant**, so dormancy is decided before the count is.
**Not enough recurring flows** appears only once no detected flow remains at
all, so it is captured before the stale file is imported.

The one-off payments are there so the dashboard renders its normal layout
rather than its onboarding empty state, which is a different screen.

## Language

English, with the browser locale pinned as well as the app's. See
[the screenshots README](../README.md).
