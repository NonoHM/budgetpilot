---
name: BudgetPilot
description: Local-first personal budgeting, an Operate surface on stock Tailwind 4
# Values are Tailwind 4.3.3's own theme (node_modules/tailwindcss/theme.css); the app's only custom
# theme entries are the four primary-action colours (#1237), the five chrome roles (#1272), the
# inverse and ink-card roles (#1462, #1670), the
# light values of rose-600 and emerald-600 (#2024) and the
# dark value of each painted step (#1462) in src/routes/layout.css, so otherwise a
# Tailwind class name is the token and these values follow the installed version.
colors:
  ink: 'oklch(14.1% 0.005 285.823)' # zinc-950, strongest text, focus ring
  text: 'oklch(21% 0.006 285.885)' # zinc-900, body text
  text-muted: 'oklch(55.2% 0.016 285.938)' # zinc-500, secondary text
  border: 'oklch(92% 0.004 286.32)' # zinc-200, every card and field
  surface: '#fff' # white, cards and fields
  surface-sunken: 'oklch(98.5% 0 0)' # zinc-50, page ground and table stripes
  surface-hover: 'oklch(96.7% 0.001 286.375)' # zinc-100
  negative: 'oklch(55.5% 0.24 17.5)' # rose-600, darkened in layout.css (#2024): spending, errors, destructive actions
  positive: 'oklch(52% 0.122 165)' # emerald-600, darkened in layout.css (#2024): income and refunds
  warning: 'oklch(55.5% 0.163 48.998)' # amber-700, every amber text; amber-600 is for icons
  investment: 'oklch(51.1% 0.262 276.966)' # indigo-600, savings rate only
  brand-accent: '#a3e635' # v3 lime-400 (Tailwind 4's lime-400 is #9ae600), the back face of the logo's ribbon; generated in scripts/brand/marks.mjs
  brand-accent-hover: '#bef264' # v3 lime-300, primary hover
  brand-accent-pressed: '#84cc16' # v3 lime-500, primary press
  on-accent: 'oklch(27.4% 0.006 286.033)' # zinc-800, the label on lime, 9.88:1
  on-ink: '#fff' # the label on the classic primary, 19.9:1 on ink
typography:
  family: 'Stack Sans Text (font-sans), embedded'
  heading-family: 'Bricolage Grotesque (font-heading), embedded: titles and the logo only'
  title:
    fontSize: '1.5rem' # text-2xl, `pageTitle`
    fontWeight: 700
  section:
    fontSize: '1.0625rem' # `sectionTitle`
    fontWeight: 700
    letterSpacing: '0.012em'
  body:
    fontSize: '0.875rem' # text-sm, the default for nearly all UI text
    fontWeight: 400
  caption:
    fontSize: '0.75rem' # text-xs
    fontWeight: 500
  figures: 'tabular-nums on every amount column'
rounded:
  table-control: '0.375rem' # rounded-md, inputTableMini only
  card-desktop: '0.5rem' # rounded-lg, cardBase at lg and up
  control: '0.75rem' # rounded-xl, every field and Button
  card-mobile: '1.5rem' # rounded-3xl, cardBase below lg
  pill: '9999px' # rounded-full, chips and badges
spacing:
  target: '2.75rem' # h-11, the 44px field and touch template
motion:
  popover-in: '160ms ease-out'
  popover-out: '120ms ease-in'
  overlay-in: '250ms ease-out'
  overlay-out: '200ms ease-in'
  press-min: '120ms'
  hover: '120ms ease-out, colours only'
  selected-pill: '250ms ease-in-out'
  drawn-check: '180ms ease-out'
  row-leave: '260ms, fade then close'
  chart-period: '800ms ease-in-out (cubicInOut)'
  page-fade: '120ms ease-out, opacity only'
  reveal: '200ms cubic-bezier(0.2,0,0,1), what a press unfolds: opacity and 4px down'
components:
  button-primary: # two looks, chosen in Settings > Appearance (#1237); lime is the default
    background: '{colors.brand-accent}'
    color: '{colors.on-accent}'
    rounded: '{rounded.control}'
  button-primary-classic: # the look before #1223: hover zinc-800, pressed black; turned over in dark
    background: '{colors.ink}'
    color: '{colors.on-ink}'
    rounded: '{rounded.control}'
  button-danger:
    background: '{colors.negative}'
    color: '{colors.surface}'
    rounded: '{rounded.control}'
  field:
    height: '{spacing.target}'
    border: '{colors.border}'
    rounded: '{rounded.control}'
  card:
    background: '{colors.surface}'
    border: '{colors.border}'
omitted: [Layout]
---

# Design System: BudgetPilot

Recorded from the code on 2026-10-31 by the D0 pass. **The code is the authority**: where this page
and a component disagree, the component wins and this page is corrected. Which file implements each
brick, and what each wave added, is `docs/reference/design-referential.md`; this page does not
restate it.

## 1. Overview

A quiet ledger. Zinc greys carry the whole interface, colour is reserved for what money is doing
(rose out, emerald in, amber for a warning), and a figure is never decorated. Surfaces are flat and
separated by one 1 px border, never by a shadow. The member is here to finish a task, so every
screen leads with the one control that does it. One screen may carry one ink card, for the figure
that answers its question.

## 2. Colors

Monochrome zinc plus three semantic hues. Measured on 458 tracked source files on 2026-10-31
(`git ls-files 'src/*.svelte' 'src/*.ts' | xargs grep -ohE '\btext-[a-z]+-[0-9]+\b' | sort | uniq -c`):
zinc accounts for every one of the top five text colours.

**The Money Rule.** Red and green mean the direction of money and nothing else. Never use them
for decoration, branding or a « nice » accent. Chart hues come from `CATEGORY_PALETTE` and
`NATURE_COLORS` in `src/lib/domain/colors.ts`, whose comments tie each hue to its text class.
Three roles in `layout.css` carry them: `positive` (money in, a success), `expense` (money out) and
`negative` (an error, a deletion, a loss, a balance below zero, a budget gone over). An amount, its bar
and its curve take the role, as `text-positive`, `bg-negative` or `var(--role-expense)`; `expense-solid`
is the bar beside a green one. `oneGreenOneRed.spec.ts` refuses any other, hex included (owner
2027-01-01, #2024). The defaults stand on emerald-600 and rose-600, darkened to hold 4.5:1 on white,
zinc-50, zinc-100 and their own tint, where Tailwind's own steps gave 3.5 and 4.3
(`themeRamp.spec.ts`).

The two colours of money are the member's to change (#2052): Settings > Appearance offers green, blue
and violet for incomes and successes, red, plum and neutral for expenses, per browser, on `<html
data-gain data-expense>`, or a colour of their own. `negative` never changes. `positive` has `-strong`, `-soft` and `-line` for a
hover, a tint and a border, `expense` has `-solid` and `-soft`. A new colour is a name in
`src/lib/domain/appearance.ts` and a block in `layout.css`, measured by the same spec. It has to stay
apart from every colour of the other row for a colour-blind eye, and from the amber of a warning: teal,
orange and pink did not. A colour of the member's own keeps its hue; `layout.css` holds its lightness so
that any of them reads, and it may look like the other row's: that choice is theirs. A free colour is
always asked with `ColorPicker`, the PDF's included. `investment` is indigo, and blue beside violet incomes.

**The Dark Theme Rule** (#1462). Settings > Appearance offers System (the default, following the
operating system live), Light and Dark, per browser, server rendered on `<html data-theme>`. Every
hue step the app paints has a light and a dark value, set once in `src/routes/layout.css` with
`light-dark()`: a Tailwind class name stays the token in both themes, and a component never writes
`dark:` for a colour. The dark values are composed, not inverted: the ground (14.1 % L) is darker
than a card (21 %), hover and border sit just above the card, muted text lands at 6.9:1, and rose,
emerald, amber and indigo take their light 400 and 300 so money keeps 4.5:1. Lime and black are not
turned over. A new hue step painted without a dark value fails `themeRamp.spec.ts`. A grey in an SVG
chart is `var(--color-zinc-*)`, never a hex. The chrome (#1272) still paints through five roles,
named as above: `bg-surface`, `border-border`, `text-ink`, `text-muted` and `bg-surface-hover`.

**The Brand Rule.** Lime-400 is the brand's colour and means nothing about money. It appears in the
logo and on the primary action, one per open screen and never on a destructive one (#1223). It
never carries white text and never appears as text on a light surface. The primary action has two
looks: lime, the default, and classic (ink with a white label, labelled « Neutral »), chosen per
browser in Settings > Appearance (#1237). Code paints a primary with `bg-primary` and `text-on-primary`, never a hex.

**The Whole Figure Rule** (#1744). An amount is never cut, never leaves its card and never runs into
its neighbour. Ordinary amounts keep the size the screen was drawn with. Past that, in this order: a
second amount beside the first takes its own line, the tiles go to fewer columns, then the figures of
one group shrink together through `fitFontSize`, never under 12 px. Where that floor is met, each
figure takes its own line. A chart axis writes « 200 M HUF » instead. An ellipsis is for names.

**The Ink Card Rule** (#1670, owner 2026-12-27). `HeroFigures` is the one dark card: the figure
that answers the screen's question, large, then the figures it is made of. At most one per screen,
never on the navigation, a list or a dialog. The ground is `bg-hero`, near-black in the light theme
and one step above a card in the dark one. Its content sits under `data-theme="dark"`, so every token
inside takes its dark value and keeps 4.5:1; never pick a light grey by hand for it. The lead figure
is plain ink and takes rose only below zero, so the Money Rule still reads.

**The Month Strip** (`MonthStrip`, owner 2026-12-30). On Upcoming bills the ink card also draws its
month: one bar per day with a payment, on a line from the 1st to the last day, today marked. It uses
the colours of the list under it (amber late, grey settled, emerald to come in, ink to pay) and says
nothing the list does not, so it has no legend. A day read is underlined and shows its date and its
payments, the late ones then the largest first, four at most and then how many are left; late, paid,
received and left out of the total are written. The
list itself is one card per
group, by how soon a payment falls, with the group's subtotal above its amounts: a badge or a word that
repeats the heading (« Paid », « fixed ») is left out.

**The Main Figure First Rule** (#1877, owner 2026-12-30). A screen that answers « how much » leads
with that amount in the ink card: what is left on Budgets, the balance on Reports, the difference on
Transactions, where the card follows the filters. A figure that only explains another one goes small,
as its `note` or on one line under the card. In a list, each row leads the same way (« 150,78 € left »,
then the bar, then « spent of limit »), what needs a look comes first, and a badge is kept only for a
state the figure does not say: « Near limit » stays, « OK » and « Over » are gone.

A debt's card (#191) leads with what is left to repay, then a date in plain ink and the interest to
come in rose: a figure that is not an amount takes no colour. The notes on how it was worked out
stay outside the card, behind an « i ».

**The Split Rule** (#191). What a payment repays and what it costs is one thin bar, `SplitBar`: ink
for the principal, rose for the interest. The two amounts are written once, under the next payment;
a list of years carries the bar and what is left, and opens on its months.

**The Remaining Rule** (#1670). The app has one texture, the fine hatching of `track-remaining`, and
it means one thing: the part of a budget not used, or of a goal not reached. `ProgressBar` draws it.
Never use it as a background, on the navigation or on a card.

**The Sign-in Panel Rule** (#1681, owner 2026-12-27). The pages before sign-in (sign-in, sign-up,
two-factor code, forced password change, forgotten password and its link) share one frame, `AuthCard`: the form, and from `lg` a
`bg-hero` panel beside it, the second and last use of that ground. The panel is the one place the ribbon is drawn large (`MonthRibbon`), so lime
appears there beside the primary action. The month falls on white faces, rises on lime ones, and the
days still ahead are hatched, « not reached » as in the Remaining Rule. No amount and no scale: it is a drawing, not a chart. Below it stands
the tagline, « Every month, unfolded. » (« Chaque mois, déplié. »). The ground is short ticks that fold
around the mouse (`TickField`). None of it is needed to sign in, and a phone shows the form alone.
« Forgot password? » stands below the sign-in button, since few sign-ins need it, and a password being
changed is typed twice (owner 2027-01-01, #2029).
Sign-up opens on the first and last name, then the email and the password; the date of birth waits
behind one line (`ProfileFields`, owner 2026-12-30, #1905). The names are optional and in sight, so the
required fields carry a star (`RequiredMark`), said once at the top of the form. Elsewhere a form marks
its rarer kind: « (optional) » where most fields are required, as Carbon does.

## 3. Typography

Two faces (owner 2026-12-27), so the app does not read as a stock template:

- **Bricolage Grotesque** (`font-heading`), bold: titles from 16 px up, and the logo. `h1` and `h2`
  take it by default. Use `pageTitle` for a screen and `sectionTitle` for a card or a section, both
  in `src/lib/styles.ts`; any other element that acts as a title takes `font-heading`. Never tighten
  its tracking: it is already drawn tight.
- **Stack Sans Text** (`font-sans`): everything else, every figure included. A heading set as a small
  label (under 16 px) takes `font-sans` back.

Both files ship with the app and are preloaded, so no page calls a font host. Each has a stand-in of
the same width and line height for the moment before it arrives. `npm run fonts:build` writes them;
`webFonts.spec.ts` fails when one lacks a character of the catalogues, the amounts or the dates, U+202F included. The dot of a
hidden amount (U+25CF) is in neither source: the build draws it. A code,
an address or a rule pattern takes `font-mono`, the system's own.

`text-sm` is the working size; `text-xs` labels and metadata. Weight carries hierarchy
(`font-medium`, `font-semibold`) more than size does. Amounts use `tabular-nums` so columns align.

## 4. Elevation & Depth

**The Flat Card Rule** (`cardBase`, `src/lib/styles.ts`): a card is a white surface with a 1 px
zinc-200 border and never a shadow. Shadows exist only on what floats above the page: menus,
popovers, tooltips, dialogs.

## 5. Shapes

Radius tracks the size of the thing. Fields and buttons are `rounded-xl` (12 px). Cards are
`rounded-3xl` (24 px) on a phone and `rounded-lg` (8 px) from `lg` up, so a phone card reads as a
sheet and a desktop card as a panel. Chips and badges are pills. Table-row controls are `rounded-md`.
Every one of them is drawn as a squircle where the browser can (`src/routes/layout.css`, #1670): one
global rule, never a class to add. A squircle cuts less of the corner than an arc, so there the radius
tokens are wider and each size reads as the one named here. Pills stay round.

## 6. Components

- **Button** (`src/lib/components/Button.svelte`): primary is the brand lime with a zinc-800 label
  (or ink with a white label in the classic look, turned over in the dark theme),
  one per open screen (a page, or the topmost dialog or sheet), danger
  rose-600, positive for a money-in confirmation; secondary and ghost are neutral. Beside a field it takes `size="field"` so both are exactly 44 px.
- **Field** (`inputBase`): 44 px high, 12 px radius, zinc-200 border, a zinc-400 focus ring. The one
  exception is `inputTableMini`, inside table rows.
- **List of choices** (`Select`, `Combobox`, `listOption`): a press anywhere on the field opens it.
  Each choice is 44 px on a phone; a list longer than the screen scrolls inside itself. Escape closes
  the list alone, never the dialog around it (#1819).
- **Bottom sheet** (`BottomSheet`, #1789): a close button at the top right, as on a window; the drag and
  Escape close it too. It is never where the focus lands. The period sheet alone has none: its own
  « Cancel » is in its footer. A delete in a sheet's header is the grey bin, apart from the close button.
- **A row that shows a transaction opens it** (#1789), on the dashboard as in the list.
- **Keyboard order** (#1990): Tab follows the order on screen (`reading-flow` where a grid places its
  blocks), and what has the focus is never under the phone's navigation bar (`scroll-padding-bottom`).
- **The way on belongs in the card, not under it** (owner 2027-01-01): with nothing left to pay, Upcoming bills
  names the next month where the next bill stands, a figure of `HeroFigures` with a chevron (`link`).
- **A budget at exactly its limit is « Used up »**, not « Near limit » (#1789): nothing is left, nothing is over.
- **Required** (#1990): the browser moves to the first empty field and says what is missing there,
  the category of a `Combobox` included. No asterisk where every field on show is required.
- **Error** (#1273): the rule every screen moves to; sites not on it yet are #1473. A refusal is
  an `AlertBanner` (`src/lib/components/AlertBanner.svelte`), or a line under the one field it is
  about. It sits beside what caused it: a refused file above the file picker, a refusal that asks
  something directly above its question, a dialog's failure inside the dialog with `focusOnShow`.
  Red marks it (a rose-300 border and the filled glyph) and the sentence is ink on the surface; a
  titled refusal keeps red for its title only. An error never fades; a success may.
- **Info icon** (`InfoTip`, `src/lib/components/ui/InfoTip.svelte`): a standing explanation, or the
  reason behind a state, sits behind the « i » beside its title or badge, never as a paragraph on the
  page (owner, 2026-12-27). The state itself (« Paused ») stays visible. A refusal is never hidden there.
- **Confirmation of a delete** (`OutcomeList`, `src/lib/components/ui/OutcomeList.svelte`): what it touches is a short list, one line per thing, label left and
  outcome right (« 12 transactions » / « To Uncategorized »), no sentences (owner, 2026-12-27).
- **Table header** (`tableHead` in `src/lib/styles.ts`): one zinc-300 rule under it (darker than
  the rows' zinc-100/200 dividers), sentence case, 12 px semibold zinc-600, no band (owner found it heavy, 2026-12-05; shadcn and the app-screen study draw none), never uppercase. Every route `<thead>` takes it; `tableHead.spec.ts` refuses a local restyle.
- **Page header stacks by width, never by the words** (owner 2026-12-05): no `flex-wrap` row
  holding a title or an action, because it wraps in one language and not the other. Stack below a
  breakpoint (`flex-col lg:flex-row`); at 390 the primary action takes its own full-width row.
- **Bottom tab bar at 390** (owner 2026-12-05): the current tab is told by its ink (icon and
  label in `zinc-950`) on the bar's own ground, the others muted; no pill, which widened a tab in
  some languages. Same as iOS and Material bottom bars. `AppNav.svelte.spec.ts` holds it.
- **Desktop column** (#1272): 240 px open, 64 px collapsed to icons, and the member chooses. Open
  is the default, because an icon alone is not universal here: each page shows icon and word.
  Collapsed, the word becomes a tooltip on the right, shown without delay, and stays the accessible
  name. No icon moves between the two states. The current page's icon takes a heavier stroke, as its
  word takes the semibold.
  **The toggle wears the brand's symbol** (owner 2026-12-26), open or collapsed: at rest the column
  starts with the logo, and the symbol gives way to the panel icon when the logo or its name is
  hovered, on keyboard focus, and always on a screen that cannot hover. The icon's chevron points
  left to collapse and right to expand. The swap is instant, since the mark is never animated. The
  button is named by what it does next; the wordmark beside it stays the link home. Ctrl+B, or ⌘B on
  a Mac, does the same, except while typing or behind a dialog.
  **A tooltip shows a shortcut** in grey after its label, without a frame, only where one exists,
  spelled for the reader's keyboard, and the control carries `aria-keyshortcuts`. Patterns read on
  2026-12-26: shadcn-svelte's `sidebar-07` block and Material 3's navigation rail (one menu button).
- **The general search** (`SearchButton`, `SearchDialog`, #1875, owner 2026-12-30): one search for the
  whole app, opened by Ctrl+K, ⌘K on a Mac. A row shaped like a field between the brand and the pages,
  the magnifier alone in the collapsed column and in the phone's header, where the wordmark gives way
  to the symbol under 360 px. The window is 576 px wide near the top of the screen, and the whole
  screen on a phone. Results come in groups, five lines at most, the group with the closest match
  first and transactions always last, so an answer that comes late moves nothing. The matched part is
  semibold, where the line sits is grey on its right. Before typing: the last three lines opened, then
  the main pages. Every line is a link. A new page goes in `searchIndex.ts`, or its spec asks why not.
  Patterns read on 2026-12-30: Monarch (same shortcut, pages and settings), Stripe (groups, « View
  all » to a filtered list), Copilot Money (transactions among the results).
- **A phrase in the general search** (#1883, owner 2026-12-30): « groceries november » gives a first
  line under « Filtered transactions », the funnel and what was read (« Groceries · November 2026 »),
  above the rows it finds. The line says everything it understood and quotes the words it did not, so
  it wraps where the other lines are cut, and a range breaks around its dash, never inside a date. Two
  meanings give two lines, with the kind under them when they read the same. A guess (a slip, half a
  name) comes with a second line that takes the word as typed, and goes below what matches as typed. A
  label that holds the whole text typed takes the place of a half-read phrase. A lone name keeps its
  own line and gets no second one. The field's placeholder shows one example, the only explanation on
  the screen.
- **The bell** (`AlertsLink`, #1458): the only count in the navigation. A row at the foot of the open
  column, above the account; the bell alone, the number on its corner, in the collapsed column and in
  the phone's header. The number is ink on the inverse ground, never rose: rose is money or an error.
  It stops at « 9+ », and the link's name says the whole number. Opening the page clears it, and a
  dot keeps what was new for that visit. Patterns read on 2026-12-27: Visa's notification tray and
  Courier's in-app centre.
- **Connection lost** (`ConnectionNotice`, #1881): the page stays as it is, never dimmed, never replaced
  by a skeleton (`isOpening` says when to draw one), and one pill says that the app retries. Anything done on the page meanwhile keeps it:
  nothing opens under the member's hands. It names the connection, never « offline », and shows only
  once a page or its refresh could not be read: no alarm for a member who is reading. Patterns read on 2026-12-30:
  Next.js's `useOffline` (the page change waits and is retried), web.dev's offline guidelines (words,
  not color alone).
- **Discreet mode** (`AmountsToggle`, #1826): one press on the eye turns every amount into `●●●●`,
  on every page, first paint included. Always four dots, never one per digit, which would give the
  size away. The sign and its color, percentages, dates, bars and the shape of a chart stay; its
  scale goes blank. The member's own name, email and date of birth turn into the same dots, and the
  initials go (#1905), in the members list too; the other members keep their name and email there, or an
  administrator could not tell them apart. No reveal on hover: a pointer crossing a shared screen would show them. A
  field shows its dots until it has the focus. The button sits beside the bell, a row in the open
  column and the eye alone elsewhere, and its name stays while `aria-pressed` and the crossed eye say it is on. The name is the one
  Banque Populaire, N26, BBVA and Trezor give it. A screen formats an amount through
  `$lib/money/display` and never through `$lib/domain`, or ESLint refuses it. Patterns read on
  2026-12-30: YNAB (six dots whatever the amount, kept per browser), Actual Budget (an eye in the
  header).
- **Connecting something outside the app** (`AlertPushCard`, #1458): a « Set up » button, and a switch
  only once a test went through, so a switch never reads on before it is. The steps are numbered on the
  screen, not behind the « i ». What has to be copied elsewhere stays until « Done ».
- **Several ways to one end** (`AlertDevices`, `AlertMailCard`, `AlertPushCard`, #1734, #1735): the one
  that needs nothing installed comes first with the primary button, the others follow with a secondary one, all in one
  card and any of them at once. What holds for all is one line under them. Where the browser forbids
  the action, the reason and its way out take the button's place: no disabled button. Once
  another way is being set up, its button leads and the first one turns secondary: one primary per
  card. What was set up elsewhere sits under a label of its own (« Other devices »), never under the
  row about this one.
- **Folding a group** (owner 2026-12-26): a heading that hides what it names is `Collapsible`. The
  whole heading is the button; its chevron points down when open and right when folded, and turns
  without the content sliding. What the reader is on stays visible under a folded heading. In the
  navigation column each group with a heading folds, remembered per browser like the column, and
  shows whole while the column is icons only. The first group has no heading and never folds.
  In a window with much to fill (owner 2026-12-31), what most members leave alone folds, and says its
  figures while folded; it stays open over one that cannot be taken. A search on the way to a field
  has the window to itself, with its own title and one way back that loses nothing typed.
  In a form (owner 2026-12-27), a list of choices folds the same way: `Collapsible` with a `value` is a
  row whose right side says what is chosen, one open at a time. A `value` of several lines goes under
  the label. What is chosen is sent folded or not.
- **Many permissions** (`PermissionPicker`, #1856, owner 2026-12-30): one line per subject and one menu
  per line (Nothing, Read, Change, Read and change), in a few folded families that say what is chosen
  in them. Never one list per verb: the same subject came back in each. Columns of checks were drawn and
  set aside: three of them leave no room for the names at 390. GitHub's fine-grained tokens and
  Stripe's restricted keys, read on 2026-12-30, give one level per resource too. The menu is a `quiet`
  `Select`: no border, at the end of its row.
- **What the dashboard asks for** (`TodoList`, #1880): one list, never one card style per subject. A
  line is an icon, what it is about, its state, and the action in words with a chevron; the whole line
  is the link. A line enters only if the member can act on it, and only if no other card of the page
  already says it (late payments stay on the bills card, and come here once that card is hidden). Rose
  for what is over or ended, amber for what soon will be, grey for the rest; the order says the same, so
  color is never alone. Three lines (`SUMMARY_ROWS`), then « See all » in place. The heading is a `Collapsible`
  inside the card, folded per browser. It must catch the eye (same day): the heading's band and its
  solid count take the tone of the worst line, so a folded list still says how urgent it is, and each
  icon sits in a round tint. Unlike the bell's, this count may be rose: it counts what is over.
  Nothing to do is said in one calm line, never by an empty place.
- **A page the member arranges** (`BlockEditor`, #1882; owner 2026-12-30): the page itself, with its
  real cards, never a drawing of it. A card pointed at grows a little and shows a hand; it is dragged
  anywhere and pulled by its edges and corners, on a grid, so everything stays aligned and the
  neighbours make room. What adds a block is a panel on the right (`SidePanel`), the counterpart of the
  navigation: closed until asked for, it takes its place beside the page, which shrinks instead of
  being covered. Its blocks sit under headings that fold like the navigation's, and keep their place
  whether shown or not. A block is dragged from it, or back onto it. Dragging is a shortcut: each card
  has a « … » with every move and size, and the keys do the same (WCAG 2.2, 2.5.7). Nothing is kept
  before Save. In one column there is no width to choose, so the page is a list of titles with two
  arrows and an eye. What leads the page (figures, to-do list) is not a block, and hiding a card never
  hides something to act on: it moves to the to-do list. No motion for a move made with the keyboard.
- **The line above a sub-page's title** (`PageTrail`, #1849): one line, never two. Opened from
  another screen, it is the way back to that screen, named by it and left as it was (filters,
  scroll, the export window with its choices); the browser's Back does the same. Opened from its
  parent or directly, it says where the page sits: « Settings › Data › PDF style » from `lg`,
  « ‹ Settings » on a phone or one level deep. The page's own name ends the trail, as text (owner's
  question, 2026-12-30: 7 of the 11 guides read include it, Carbon and GOV.UK leave it out). A new
  sub-page adds its trail to `src/lib/navigation/places.ts`. Read on 2026-12-29: NN/g (a breadcrumb
  shows the hierarchy, never the session's history), GOV.UK (a back link and a breadcrumb never
  together; back to the page « in the state they last saw it »), Android (Up never leaves the app).
- **Many settings** (`SettingsCategories`, #1878, owner 2026-12-30): one page per category, each with its
  address. From `lg` the list stays beside the settings, so another category is one press away; on a
  phone the list is a screen, and each line says what is in force. The list itself does not fold: eight
  lines fit. A limit rarely changed folds at the end of its own category, never in a catch-all
  « Advanced ». Past fifteen or so lines, group the list under small titles that stay visible. A
  setting's address is its page and `#setting-<NAME>`, and opens the fold it is in. Read on 2026-12-30:
  Android (subscreens from 15 settings, the value in force under each title), GitLab (folded sections
  on one page leave people guessing where a setting is).
- **Header actions at 390, one rule** (owner 2026-12-05): under the title, every action is a
  worded 44 px button, never bare text; the primary leads alone on its row and is the only filled
  one; secondaries are bordered and share rows by two at equal width. A label never takes two
  lines: on a narrower phone the longer one takes more of the row (owner 2026-12-27). Tokens `headerActions`,
  `headerActionPair`, `headerAction` (`styles.ts`); `headerActions.testing.ts` asserts it on every
  screen. The one exception is a universal icon (the export arrow, owner 2026-12-04): a named 44 px
  square beside the primary. On Transactions, where the list has to start on the first screen, the
  primary shares that row with « Add », in two equal parts (#1789). The round « + » is gone from headers.
- **The list starts on a phone's first screen** (transactions, #1979; owner 2026-12-31): the first row is
  whole above the navigation bar on a screen 844 px high, at 390 and at 320, whatever is waiting. What waits for the member (to
  classify, transfers to link) is one line that says how many, closed at first, and opens in place
  (`Collapsible` with `phoneOnly`). A filter at rest lives in the « Filters » sheet; only a filter in force
  takes room on the page, as a chip with its own ×. The order is offered from eleven rows on. The search field shows its choices once entered. From
  `lg`, nothing folds.
- **List summary at 390** (transactions): the count is the list's title, 16 px semibold ink; the totals
  lead the page in one card. From `lg` count, totals and pager share one bare line right above the table card (no card of its own, and outside the column the detail panel narrows). Pager:
  chevrons with « 1 / 3 » between, the word as accessible name; « Filtres » carries a funnel
  beside its word. `Pager` is the only one.
- **A table that sorts** (`DataTable`, #1879): a column title is a link, its arrow says the order, and
  only the column in force carries `aria-sort`. A sort follows what the row shows, so none
  on the label, a name the app works out of the bank's text. The label never gives way: where the table is
  narrow, a page with no tag gives up its tags column, a page with some folds the date into the label. One row height, panel open or not, so a pressed row stays put.
  Where a title cannot carry the order (phone, narrow table), one `Select` says it in words, as an order
  (« Newest first », « Expenses first »: « Largest expenses » read as a filter), on the pager's row, never on a row of its own above the list. Day headings only while the rows follow the days.
  Rows per page (`RowsPerPage`: 25, 50, 100, cookie `bp-rows`) sit under the list at the left, once there
  are more than 25 rows. A short table inside a page (`/reports`) sorts too, under a name of its own in the
  address, with no search, no rows per page and no menu on a phone.
- **Columns to choose and move** (`ColumnsMenu`, `onplace` of `DataTable`, #1879): one worded button, « Columns »,
  above the table, from `lg`. One list says it all: the columns shown in their order, each with its check and two
  arrows, then the hidden ones, then « Restore columns » once something changed. A title is also dragged, as a
  shortcut (WCAG 2.2, 2.5.7): the column fades, a line as tall as the table shows where it lands, and the cells
  slide there. Two columns never leave (`fixed`): what the row is, and its amount. The free column keeps 180 px,
  and past that the table scrolls sideways in its card, never the page, with the pager still under it.
  The choice is one cookie per table that the server reads, so the first paint is already right.
- **Rows to tick** (`createRowSelection`, `picking` of `DataTable`, `pick` of `ListCard`, #1879): a mode entered
  with « Select », so no box shows at rest. The whole row ticks and its round check (`CheckMark`) takes the
  first column, or the avatar's place on a card. The count line becomes the action bar, at the same height so that no row
  moves, and stays in view while the list scrolls; on a phone the actions sit at the bottom, in the
  navigation's place. « Select all (38) » names every result, not the page, and the limit is said before the press.
  Ticks outlive a page and an order, never a filter. The result is one line that stays in view, with « Undo », until the list is another one. Sums are one per currency, and none past two. A ticked row is
  zinc-100, where the quiet texts go one step darker (rose-700, zinc-600) to keep 4.5:1.
  Rows also tick without the button (`rowGestures`, owner 2026-12-31): on a phone by holding a card or tapping
  its round, with the mouse by Ctrl or ⌘ and click, by Shift and click up to that row, and Ctrl+A in the mode. These
  are shortcuts: the button stays. A mode entered from a row ends with its last tick. Middle click still opens a tab.
- **A list that may be very long** (`LongList`, `pageOf` in `src/lib/domain/paging.ts`): imagine a million
  rows (owner 2026-12-30). The server reads one page of 50 and counts 10,000 at most, then the count says
  « 10,000+ ». `orders` gives the phone its sort in words, once there are more than ten rows; `size` the rows
  per page; `searched` how many rows a search reaches, when the list folds some away (the predefined rules). Search, filters and page live in the address. The rows stay the screen's own: a table from
  `lg`, cards below. A short list shows no search and no filter, and a list on another screen is a summary:
  three rows (`SUMMARY_ROWS`, owner 2026-12-30), the last ones when they are dated, then « See all (2,000) », there
  only when rows are left out. A fourth row is behind it too, never an exception. The strip is `SeeAll`: a link
  when the list has a page of its own (typed exchange rates, #1910), else a button that opens the others in place
  (#1912); `foot` sets it across the foot of a card. An action on everything found goes beside the count; when
  its rows are each a check to make, it acts on the page in view and says how many (« Link these 50 », #1913).
  An action on one row comes back to the same search and the same page (`actionHere`).
  First use beside a table: `/admin` (#1878).
  A list with no row worth a glance on the tab that leads to it is one line there: its name, its count, a chevron
  (Settings « Lists », #1909). `LongList` decides when its search is worth drawing; the page gives its words only.
  A row that must be seen whatever the order comes first of the three: this session (#1911). A button that acts on
  the whole list stays beside its title, and leaves while a search hides some of what it would act on. What to do
  about a row is said above the rows, never under fifty of them.
- **A moment in a list** is `formatMoment`: « 24 déc., 09:30 », the year only when it is another one.
- **Editing a row of a long list** is a dialog that holds every field of it, colour included, and one Save. The
  row shows the result, never the controls (nine swatches on each of 200 tags made 24,000 px, #1909). A dialog's
  fields are bound to a draft that is never null: a saved form is reset after its dialog closed.
- **One action, one message** (owner 2026-12-30): fifty rows done at once say it once, with the count. Files
  refused together share one banner, three lines and « See all (50) » (`BannerLines`, #1912), and so do the accounts
  a sync skipped: what to do about them sits behind its info icon (owner 2027-01-01, #1996).
- **Pressed state** (`src/lib/press.ts`): held for at least 120 ms so a quick tap is still seen.
- **Motion** (`src/lib/motion.ts`): enter eases out (`--ease-settle`, the same curve as
  `EASE_OUT`), exit eases in, never a bounce; reduced motion
  sets every duration to exactly 0 s (`src/routes/layout.css`). The one longer movement is the
  sign-in panel's ribbon: 2.2 s, once, on arrival, never after a refused form and never in the way
  of typing. The eye of a password field is struck through in 180 ms.
- **Choosing a password** (`NewPasswordField`, owner 2026-12-27): three bars under the field, one word
  on the right (Too short, Weak, Fair, Strong) and one hint on the left, never a list of rules. The
  word carries the level, the colour repeats it. Bars fill in 180 ms, only
  when the level changes. It advises and never blocks.
- **Motion answers an action, once.** Nothing moves for a key press repeated in series, on arrival (the sign-in
  ribbon aside) or for decoration, and every icon not named here stays still. No animation library.
  - _A result worked out as it is typed_ (`RepaymentFields`, `PlanFields`): the block fades in once, when it first has
    something to say, and its figures then change in place. Digits roll and bars move only after a
    save. What opens under a row fades in (`reveal`) and the chevron turns; the rows below do not slide.
  - _A chart whose period changes_ (`redrawn` in `src/lib/redraw.svelte.ts`, #2016): the old drawing becomes the new
    one in 800 ms, slow at both ends, and a choice made on the way leaves from where it is. Never through a blank
    chart. At once on arrival, when only its figures change and for the arrows. What is read (columns, labels, totals)
    is at its new place at once. Bars that show fixed months never move.
  - _How long_ (owner 2027-01-01: 500 ms with a sharp curve read as too fast): what the eye follows from one shape to
    another takes longer and starts slowly. A window takes 250 ms and leaves in 200, a sheet 300, the pill 250. A
    press, a hover and a menu stay under 160 ms: they are an answer, and waiting for them is felt.
  - _Saved_: on a form that stays open, the button itself answers with a drawn check and « Saved »
    for 1.5 s, after the server's yes, at a width that never changes (`Button`'s `doneLabel` and
    `createFlash`). A form that closes on success needs nothing more.
    With no button, each change is saved as it is made: nothing shows at rest, then the same drawn
    check and « Saved » for 1.5 s beside the title of the group that changed, never only at the top
    of a page longer than the screen. The focus stays where it is, since the next field may already
    be in use. A refusal puts the old value back with one line under that row.
  - _A row of settings_ (`SettingRow`): the name, an « i » only when the name cannot say what it does,
    the control at the end. What the member cannot change is plain text with a lock and where it is
    set, never a greyed control. A change that ends or opens something for others says so, with
    counts, in the confirmation (`AccessConfirmDialog`'s `details`).
  - _A switch_ (`Switch`): the track is filled, zinc-900 on and zinc-200 off, with the knob in the
    colour of the card. The light off state is the owner's choice (2026-12-27): a zinc-500 outline was
    tried (#1764) and found heavier. Off is 1.27:1 on the card, under the 3:1 of WCAG 2.2, 1.4.11, so
    the name beside a switch and the knob's side always carry the state too.
  - _Selected_: in a track of joined tabs the ink pill slides to the new tab (`slidePill`); separate
    chips only change colour. A check the member has just ticked draws itself.
  - _Dealt with_: the row fades, then its place closes, and the focus goes to the next row
    (`rowLeave`, `focusNeighbour`). A list replaced by a filter does not animate. A table row only
    fades.
  - _Icons that answer_: copy becomes a check (`CopyButton`), the sync glyph turns while it syncs,
    a chevron follows what it opens, the eye follows the password it shows.
  - _Another page_: its content fades in, the navigation stays still. Opacity only, because a
    transform would move the page's `fixed` bars. A filter or a selected row is not another page.
- **A figure that changes** (`RollingAmount`, #1670): the new amount is in the page at once and only
  the digits that differ slide in, up for a rise and down for a fall, 360 ms each. Never count from
  zero or through values in between: they are sums that do not exist. Nothing moves on arrival, only
  after the member changed something. It is for the headline totals of a screen (dashboard, reports, budgets, transactions), never in
  a list, and never where a pointer changes the figure as it moves (the net worth chart).

- **A mail** (`composeMail`, `src/lib/server/mail/compose.ts`, owner 2027-01-01): one look for all of
  them, and a caller gives words, never markup. The icon and the name, then one card. Its head is the
  ink ground of the Ink Card Rule: a picture of what the mail is about (a Lucide icon in ink on a lime
  tile), the subject as its title, short lines. Under it, what the mail is for, large: each fact in
  bold under its label, one lime button, a code. Last, what to do if it was not expected. An alert has
  no amount, so no chart either. How to stop them stands below the card. The subject does not repeat
  « BudgetPilot », which is the sender. The plain text version is made from the same fields. Nothing
  is fetched: system fonts, and the pictures travel in the mail, on their own tile since some readers turn
  the colours over. A mail about a changed access has no button, so a link in one is a fake.

## 7. Do's and Don'ts

### Do

- Judge every screen first by how few steps its journey takes (`PRODUCT.md`, principle 1).
- Reuse `inputBase`, `cardBase`, `transitionHover` and `Button` sizes rather than retyping classes.
- Keep a 44 px target on every control a thumb can reach.
- Give every figure `tabular-nums` and its sign colour from the Money Rule.

### Don't

- Add a gradient, a glow, or a shadow on a card at rest. The hatching of `track-remaining` is the one
  exception, with its one meaning.
- Use rose or emerald for anything that is not money direction or an error and success state.
- Set text in zinc-400 or amber-600 on white: both fail WCAG AA text contrast. They are left to icons
  and to disabled controls; `mutedText.spec.ts` refuses the rest (#909, #2024).
- Put a fixed width on a row of controls or words. With the browser's text at twice its size a phone
  shows half as many, so the row wraps and nothing leaves the screen (`e2e/page-health.spec.ts`).
  Setting `font-size: 200%` on `<html>` is not that test: the breakpoints stay where they were.
- Add a third typeface, load one from a font host, or set a figure in the heading face.

## 8. Screen review rules

The owner's rulings from the wave 0 review of every screen (#1295, December 2026). They bind the
next redesign as much as this one; the design referential records which file carries each.

**Review a screen from the member's seat, at 390 and at 1280, light and dark.** For every element
ask: why is it here, is it useful, how would I do this action without being told, is it aligned
with its neighbours, does it sit in the surface or float on it. A finding fixed on the phone is
checked on the desktop the same day: the two widths drift apart when only one is looked at.

**Read how the comparables do it, online, before deciding.** YNAB, Actual, Monarch, Trade
Republic, Revolut, and shadcn or Tremor for the components. A pattern recalled from memory is not
evidence; open the product's page or a screenshot and say which one the choice follows. Then
decide, and say why: a choice the owner questions is argued, not conceded.

**No text that is not needed** (owner 2027-01-01). Every sentence on a screen passes one question:
would the member act differently without it? If not, it goes. If only some need it, it goes behind the
info icon (`InfoTip`). What stays in sight: the state, what is asked, the format of a field, what cannot
be undone, and any refusal. « Livret A: not synced » is the line; why, and what to do, is the help.

**Icon, text or both** (NN/g icon usability; WCAG 2.2 1.1.1, 2.5.8 and 4.1.2):

- An icon alone only where it is universal: edit (pencil), delete (trash), download, back
  chevron, close, add, overflow « ⋮ ». It carries an accessible name and the same word as a
  tooltip, and keeps a 44 px target.
- An icon that is not universal keeps a short word beside it, and once one action of a row carries
  a word, every action of that row does: a worded key beside a bare trash read as two styles.
- A word that repeats what an icon or a control already says is cut from the screen and kept in
  the accessible name: the export control is the download icon alone.
- A header over a column of icons is hidden visually and kept for screen readers.
- A create action is a verb and a noun (« New account », « Create a user »), never with a leading
  « + » in its label: the verb already says it, and a screen reader read the sign aloud. The « + »
  is the icon-only create button at 390. `createLabelsNoPlus.spec.ts` holds the five labels.

**Row actions.** A desktop table row shows its actions as visible icons (`RowActions`): a bare
« ⋮ » in a table hides two actions a mouse reaches in one click. A card, at any width, keeps one
« ⋮ » (`RowMenu`), because a phone card has no room for a row of icons. At most two icons on a row (the
frequent edit and the delete); a third action, and any rarer one, goes into a « ⋮ » after them, so
the column never grows and the commonest actions stay one click away. **Three rare actions or more** and none of them frequent:
the « ⋮ » alone, with no icon beside it (the members of `/admin`: open, change the role, reset the password, delete). The same threshold as
[Carbon's data table](https://v10.carbondesignsystem.com/components/data-table/usage/) (fewer than
three actions: inline icons) and
[PatternFly's overflow menu](https://www.patternfly.org/components/overflow-menu/design-guidelines)
(no menu for two actions or fewer), both read on 2026-12-04. Delete is neutral at rest
and turns rose on hover: rose on every row reads as an alarm and drowns the figures. Every glyph is
a Lucide one named once, in `Icon`, for what it means (#1693): ESLint refuses an `<svg>`, a Lucide
import or a typed « × » anywhere else, and lists the drawings that are not icons (charts, spinner).
A row's menu is « ⋮ » at every width, and an empty page wears its own navigation icon; a new screen
reuses it, `IconButton`, `ListCard` and the other bricks in `src/lib/components/ui/` before drawing anything.

**A row that opens its card** (owner, 2026-12-30, the members of `/admin`). A click anywhere on the
row opens a `Modal` with all there is to know of that line; the list behind keeps its page, its search and
its scroll. An action that changes one line of the card **is** that line (`ChangeRows`: what it is, where it
stands, a chevron), and the foot holds only the two that are about the whole account, side by side: suspend
and delete (owner 2027-01-01: five actions, one a line at the foot, piled up; custom roles will bring more).
Google Workspace's admin console does the same: the password and the sign-in cookies are reset from their own
line of the user's Security section (read 2027-01-01). The row's « ⋮ » lists the same actions in words, with
the same icons. The card opens at once, on what the list has already read, so nothing
loads inside it. The click on the row is for the mouse only: the row's name is a real button for the
keyboard and screen readers, and the « ⋮ » starts with the same « View account ». An action asked
from the card or the menu is sent without a reload, and its error shows in the dialog that asked.

**The space between actions is measured on what is drawn** (owner 2026-12-30): from an icon or a button's
border to the next one, the same all along the row, 14 px on a phone and 18 px above. A bare icon beside an
`IconButton` takes the same empty side (`pr-3.5`), since a 44 px area hides 14 px of space around its icon.

**A card that opens something says so.** A tappable card with no visible action ends in a chevron,
so the member does not have to hover to discover it.

**Charts sit on the page.** A hero chart (net worth) is drawn on the background without a card
around it, as Trade Republic and Revolut do: the frame took width from the curve and added
nothing. Its periods sit together as words, no pill: the chosen one in ink and semibold, the
others zinc-500 (Trade Republic). A finger or pointer on the curve puts that point's value in the
headline and its date in the line under it; letting go restores the total.

**A curve keeps its height on a phone** (owner 2026-12-30). It is 224 px high there, whatever its
width, and drawn at its own size: a fixed 600 x 160 drawing shrank to 84 px, lines and dots with it.
On the phone the forecast of Reports has no card either. Periods are `ChartPeriods` on every curve,
never a segmented control: its black pill was as heavy as « Today » just under it.

**A chart's marks are read in a card** (#1893). `ChartCard` is the one card a chart floats over
itself, on its mark and never past the chart's edges. A new chart takes `ChartReader`, which draws it
and gives the same gestures everywhere: the mark nearest to the mouse or to a finger, tapped or
dragged, so a thin bar needs no aim; one tab stop, then the arrows, Home and End; Escape closes
without moving the focus. Its card stands under the chart, so the
figures above stay whole; on a tall curve (`top`) it stands on the day read. The card fades in once and never slides from mark to mark, and the marks
not being read fade back. The exception is a curve under its own headline (net worth): its value goes
there.

**A ring says the slice read in its middle** (`DonutChart`, #2021). On the ring or on its row, each lights the
other: the other slices fade back, the row takes a ground, and the middle, which holds the total at rest,
gives the name and the amount. Nothing floats over it. Same gestures as `ChartReader`, through
`ChartReading`, which a chart of another shape takes too. In a dialog, a first Escape closes the
reading alone.

**Airy, quiet controls.** Settings > Display preferences is the reference screen: full-width rows
that are the target themselves, a chevron for a row that leads somewhere, selects without a border
inside a table, and room between groups on the phone. Labels are short: a label that wraps at 390
is rewritten, and a screen's own name is not repeated in its buttons (« Restore defaults », not
« Restore default categories » on the categories screen).

**A list to accept or leave out is rows, not boxes** (owner 2026-12-06, on « Fill from history »,
#1522: « ugly », « AI-looking », checkboxes unpleasant on a phone). The brick is `CheckRow`
(`src/lib/components/ui/CheckRow.svelte`). The whole row is the target,
56 px at least (44 in a form
dialog, beside other fields); the native checkbox stays for the form and the screen reader, visually hidden,
and is drawn as a round 24 px check at the row's right edge, filled zinc-900 when kept (it turns light in the
dark theme, where the inverse grey read too close to the ring), a zinc-500 ring when left out (3:1,
WCAG 1.4.11). A row left out keeps its place: muted name, struck amount. A fact every row would
repeat (« No budget yet ») becomes one group heading instead, and the riskier group comes first
(« Changes » to a limit already set, then « New budgets »). The one primary names its count
(« Save (8) ») and stays in view at the bottom of a scrolling dialog, never over a row. Comparables
read online on 2026-12-06: Copilot's « Rebalance budgets » and YNAB's Auto-Assign preview a
proposal and save with one button; Actual applies a 3, 6 or 12-month average from a menu; none
puts a square checkbox on each row.

**`OptionRows` is its one-answer sibling** (#1720): `CheckRow` keeps or leaves each row, `OptionRows`
(`src/lib/components/ui/OptionRows.svelte`) picks one row of a short list, as a radio group. The chosen
row is tinted and carries a bare check at the right edge; the others carry nothing, so one answer never
looks like several. A list that offers one option is not drawn.
The rarer choices fold under one last row, `more`, which names them, or the one chosen among them. It
opens by itself on a choice kept from last time (#1723).

**An export says what leaves before it leaves** (owner, #1720): one dialog behind both doors, the count
and every filter named and wrapped, never cut. A refusal is read in the dialog, with the choices kept;
the dialog closes once the browser has the file. Empty, it offers no format and no export.
What a format leaves behind is one line under the rows, only once it is chosen (#1723).

**On paper** (#1722, owner 2026-12-29: it has to look like it comes from BudgetPilot,
`src/lib/server/pdf/report.ts`). The first page opens on an ink panel, edge to edge: the logo, the
title, what the file covers, and the ribbon of the sign-in panel over the short ticks of its page.
It ends rising, since one that ends low reads as a loss. It is a drawing, never a chart of the file,
and no text runs over it. Its faces are flat and it folds three times: a shade beside each fold was
refused, then five folds, one and two (owner, 2026-12-30). Below, ink on white and thin rules: the
figures, then the lines, in the screen's order. In « By category » a lime bar, its ends round as in
the app, repeats each expense against the largest. The pages after open on a thin band, the title
and the filters, because one may be printed alone. Column titles come back on every page, the page
number says out of how many, amounts line up on the right in figures of one width. Green stays for
money in. Everything is tagged for a screen reader, and what only decorates is marked as such.

**The look of a PDF is chosen by eye** (#1722, owner 2026-12-29: BudgetPilot by default, all of it
configurable; `PdfStyleEditor`). A preview of the first page follows each choice and stays in sight,
above the choices on a phone. Every choice is saved as it is made, with no « Save ». The preview is
drawn from the constants the server prints with (`src/lib/pdf/`), never from a second set. A member
starts from the administrator's style, and « Back to the starting style » returns to it. Green and red
stay for money whatever the color chosen. A logo can have a white plate over a dark header, so a dark
one is never lost.

**A page with many settings is made of folded blocks** (owner, same day: « Police logo etc plus de
personnaliser modulaire »). One is open at a time, the first on arrival. Each folded one says what is
chosen in it, so nothing has to be opened to be read. The heading pressed stays under the finger when
the block above it folds. On a phone the preview goes to the part of the page being changed.

**`OptionTiles` is for choices told apart by a picture** (`src/lib/components/ui/OptionTiles.svelte`):
one tile each, the picture above its name, the chosen one ringed in ink. `OptionRows` stays the answer
for choices told apart by words.

**One day in a form comes from the app's calendar** (owner, #1523). The usual choices first, in one
tap, then « Another date », which opens `DayPicker` in the flow of the form, never as a window over a
dialog. A day is always chosen, the calendar closes on the pick, and the days out of reach are off.

**A window that is only read closes from its cross** (owner, 2026-12-30, a goal's detail): title on the
left, cross at the top right, at every width, and no « Close » button under the text (`variant="reading"`
on `Modal`). A form keeps « Cancel » at the bottom, beside the button that saves.

**A value shown once is hard to lose** (#1523, the new access token). Its dialog closes only from
its own buttons (`stayOpen` on `Modal`), opens on « Copy », and a copy the browser refuses is said
beside the button, never swallowed. A form dialog opens on its first field (`data-autofocus`), and
the retry after a refusal goes back to the field refused, not always to the password. A dialog
that confirms something opens on its field only when all it says sits above that field
(`startInField`, #1737): elsewhere the focus would skip the name of what is about to go, and take the
page's keyboard shortcuts away.

**A group that cannot do anything yet goes last** (#1737, the AI card of the admin page while no model
is set up), and what is not available says why in its row, never as a control that answers nothing.

## 9. Brand

The mark is a ribbon folded twice: two front faces and one back face, on an ink tile. Every file is
generated by `npm run brand:build` from `scripts/brand/marks.mjs`; the list of files, their sizes and
what reads each one is `docs/reference/brand-assets.md`, and the reasons behind each choice are
`docs/explanation/brand-identity.md`.

- **Colours.** Ink zinc-950 `#09090b`, paper zinc-50 `#fafafa`, accent lime-400 `#a3e635`. The
  accent is the ribbon's back face in every colourway except the one-colour ones, where each fold is
  cut as a 0.75-unit gap instead, so the ribbon never prints as one solid zigzag.
- **Which file.** `-light` on a light background, `-dark` on a dark one, `-black` and `-white` where
  only one colour can be printed. The app icon is always the ink tile, whatever the background.
- **In the app.** `BrandLink` (`src/lib/components/ui/BrandLink.svelte`) is the horizontal lockup
  with the name as live text: the symbol is 1.64 cap heights tall and sits 0.36 of its own height
  from the name. Use it wherever the app shows its name; do not retype the image and the text.
  `BrandSymbol` is the symbol alone; the navigation column draws it inside its toggle.
- **Clear space.** Keep empty space around the logo of at least half the symbol's height on every
  side.
- **Minimum size.** The symbol alone, 16 px tall. The horizontal logo, 20 px tall. Below these the
  fold stops reading.
- **Wordmark.** Bricolage Grotesque Bold, the heading face, outlined so it renders the same
  everywhere. In running text the name stays in the text face, like any other word.

### Don't

- Recolour the ribbon, swap its faces, or put the accent on a front face.
- Stretch, rotate, outline, shadow or animate the mark.
- Put a `-light` file on a dark background or a `-dark` file on a light one.
- Edit a file under `static/brand/` by hand: `brandAssets.spec.ts` fails, and the next build
  overwrites it.
- Put white text on lime: 1.51:1, against 4.5:1 required by WCAG 2.2 AA.
