# Screenshots

One convention for every image in this repository.

## Naming

`<state>-<viewport>.png`, where `<viewport>` is one of:

| Viewport  | Size        |
| --------- | ----------- |
| `desktop` | 1280 x 1080 |
| `mobile`  | 393 x 852   |

Every image holds twice that many pixels, so it stays sharp on a dense screen.
Desktop is 1280 wide because a page draws its images about 830 pixels wide:
text captured at 1920 came out too small to read.

A state with no `mobile` file means the mobile rendering does not differ in
any way the page is trying to show, not that it was forgotten.

## Where images live

- **This folder** holds the image the root `README.md` embeds. It
  is the product's shop window, and it is generated, not taken by hand.
- **One folder per feature** holds the images a documentation page embeds,
  for example [`split/`](./split/). Each has its own README recording how
  its data was produced.

## Figures that move on their own

The dataset behind every generated image is relative to the day it was
captured. A screen showing a countdown, a deadline or a per-day rate
therefore renders a different number every time it is shot. The dashboard's
budget alert is the clearest case: one capture reads `€11.90 remaining, 22
days left, about €0.54 a day` and the next reads `€11.90 remaining, 21 days
left, about €0.57 a day`. Nothing changed but the date.

**That is not a defect and it is not something to re-measure.** Each figure
is correct on the day it was taken. Alt text quoting one of these numbers
has to follow the image it describes, so a reshoot usually means editing the
prose beside it too.

The consequence worth planning for: **a reshoot is never scoped to the
change that prompted it.** Retaking two images after a string fix
re-rendered five others in the same groups, identical except for their
dates. Capture the whole group, then keep only the files the change actually
touched and restore the rest.

## Language

Every image is captured in **English**, with both the `PARAGLIDE_LOCALE`
cookie and the `Accept-Language` header set, and the generator reads the
rendered `lang` attribute back before it writes a file.

**The category names are no longer something to check by hand.** A category
has one name, the one stored, so the 14 built-in ones would read
`Alimentation` and `Loisirs` on an otherwise English page. Both capture
scripts therefore post `/categories?/adoptDefaultNames` as part of signing
in, which is the same action the offer on the Categories page drives, and
every surface then agrees: the list, the pickers, the report labels and the
search all show the English name.

This used to be a manual rename performed through the Categories page and
recorded only in this paragraph, which is precisely the shape that gets
forgotten by whoever reshoots next. It is now part of the scripts, and it
fails the capture rather than passing quietly: the action refuses when it has
nothing to rename, so a seeder that stopped creating the defaults or a locale
that failed to pin stops the run instead of writing French images.

## Reproducing every image

Both scripts run against the same throwaway instance. The first builds and
seeds it, and `KEEP_SERVER=1` keeps it up once its own image is written:

```bash
SCRATCH_DIR=/tmp/bp-demo KEEP_SERVER=1 node scripts/demo-screenshots.mjs
```

Then, in a second terminal:

```bash
node scripts/doc-screenshots.mjs
```

With no group named, it captures every group in one run. Each group that
needs more than the seed creates it first through the app's own screens:
the two imports, the linked savings goal, the invitations. Each checks first
and creates only what is missing, so naming a group again does not add a
third import.

`transactions`, `receipts`, `tags` and `alerts` run after the groups that show
figures, because the statements they import add to those figures.

Two-factor runs last because it turns two-factor on for the demo account,
and every later sign-in would stop at the second step. Reshoot on a fresh
instance. The `admin` group signs in as the bootstrap admin, set with
`DOC_ADMIN_EMAIL` and `DOC_ADMIN_PASSWORD`. The `logging` group needs
Grafana and a planted failure, so it runs only when named (see
[`logging/`](./logging/)).

## Reproducing the three README images

```bash
SCRATCH_DIR=/tmp/bp-demo node scripts/demo-screenshots.mjs
```

The script builds the app, starts it against a throwaway SQLite database,
seeds a fictional dataset through the real HTTP form actions, and writes
`dashboard-desktop.png`, the README's only screenshot, and the sign-up form of
[`getting-started/`](./getting-started/). Each feature page carries its own.
No real financial data is involved anywhere: every merchant, amount and
account name is invented.

Two things about it are worth knowing before changing it.

**Its dataset is relative to the day it runs.** The previous version pinned
every date to a fixed calendar, so its output was correct on the day it ran
and decayed silently afterwards. That is how the README shipped a dashboard
image with a cash-flow card reading `+€0.00 projected by month end` and a
navigation bar missing a page that had since been added.

**It asserts what each image is supposed to show before writing it.** The
dashboard must show a non-zero forecast, the budgets page must show one
category over and one under, the net worth page must have a history chart.
A generator that cannot fail always produces something, and something is
exactly how a forecast of zero became the headline image.
