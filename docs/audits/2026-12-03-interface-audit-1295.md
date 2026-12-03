# Interface audit, every screen at 390 and 1280, English and French (#1295 W0-1)

Run 2026-12-03 against `main` at `3c38de4f`, on the production build (`vite preview`) seeded by
`scripts/demo-screenshots.mjs` (synthetic data, no real statement). Wave 0 of 1.5 rebuilds the
screens on shared bricks, one PR per family; this page is the list those PRs start from. Each
family PR cites its findings here and closes them, or says why not.

## Method

- **Walk**: 14 routes (13 screens: `/register` redirects to sign-in while registration is closed)
  x 2 widths (390x844, 1280x800) x 2 locales = 56 pages, each in a fresh
  browser context, logged in as the demo member (admin for `/admin`). Per page: bytes, `h1`,
  scroll depth, horizontal overflow, visible controls, primary (lime) count and position, targets
  under 24 px, text under 12 px, axe-core WCAG 2.2 A/AA. Calibration: `/login` must count exactly
  one primary, and did. Re-run: `node docs/superpowers/walks/1295-audit.mjs` against that instance
  (the script and its output are in the gitignored notes; this table is a snapshot of one tree).
- **Critique**: `impeccable` critique, two isolated assessments (A: design review on the 56
  screenshots and the source; B: the deterministic detector on `src/routes` and
  `src/lib/components`), then `design-taste-frontend`'s `lint.mjs` on the same sources.
- **Severity**: P1 a member misreads a figure or cannot find or use the screen; P2 friction,
  repetition, jargon; P3 polish. None of the findings below meets the bar in AGENTS.md
  « Security boundaries » (no false figure, no data loss, no wrong stored value); the closest,
  the dashboard forecast, is a correct figure labelled so it reads as a balance.

Not walked: the import steps after a file is chosen, the Reports « Month by month » and
« Forecast » tabs, menus and dialogs (More, avatar, edit panels), error states and toasts, hover
and focus states. Each family PR walks its own.

## Measured, per screen

Figures are for English; French moves bytes and, by a tenth of a screen or one control, Dashboard,
Rules, Settings and Admin. « Primary in view » is whether
the first primary button sits inside the first viewport. Amounts and counts quoted below the table are read off the screenshots
(`scr/1.5/W0-1/before/`, gitignored); lint and detector counts come from their own runs.

| Screen         | Screens of scroll 390 / 1280 | Controls 390 (in view) | Primary in view | axe                               | Text < 12 px 390 |
| -------------- | ---------------------------- | ---------------------- | --------------- | --------------------------------- | ---------------- |
| Login          | 1 / 1                        | 5 (5)                  | yes             | clean                             | 0                |
| Dashboard      | 2.9 / 1.8                    | 21 (14)                | yes             | nested-interactive 1              | 12               |
| Transactions   | 3.6 / 2.8                    | 45 (24)                | yes             | aria-required-parent 3 (390 only) | 6                |
| Budgets        | 1.2 / 1.1                    | 15 (15)                | yes             | clean                             | 10               |
| Reports        | 3.8 / 2.5                    | 13 (13)                | none            | clean                             | 17               |
| Net worth      | 1.4 / 1.2                    | 22 (20)                | yes             | nested-interactive 1              | 11               |
| Upcoming bills | 1.3 / 1.3                    | 16 (16)                | none            | clean                             | 22               |
| Categories     | 3.7 / 1.5                    | 52 (19)                | yes             | clean                             | 5                |
| Rules          | **30.4 / 11**                | **488 (22)**           | yes             | clean                             | **178**          |
| Import         | 1.2 / 1.1                    | 11 (11)                | yes             | clean                             | 5                |
| Imports        | 1.2 / 1.1                    | 12 (12)                | yes             | clean                             | 5                |
| Settings       | 4.2 / 3.2                    | 19 (11)                | swatch only     | clean                             | 22               |
| Admin          | 1.3 / 1.1                    | 14 (13)                | yes             | clean                             | 9                |

No page overflows horizontally at either width. Rules ships 863 KB of HTML; Categories, Import and
Admin render their heading twice (a mobile tree and a desktop tree in one page).

## Per screen: the first question, and the findings

The first question is the member's, in their words. « Answered » is on arrival, 390 / 1280.

**Dashboard**, « how am I doing this month? », partly / yes.

- P1 The red « -€993.99 projected by month end » is the net change projected to month end, while the projected
  balance is the small green « Estimated balance on Dec 31: €3,456.01 » under it, and the chart
  ends high. It reads as an overdraft. On this data it also equals « Still to pay · next 30 days »
  one card up, a different quantity that coincides only when no income falls due. Lead with the
  balance; the change is its second line.
- P2 « Real analysis · 1 NATURE », « Insights · 2 TO REVIEW » collapsed: jargon, and the thing to
  review is hidden.
- P2 At 390 the three KPI tiles take a full screen before any content.

**Transactions**, « what did I spend, and on what? », partly / yes.

- P1 At 390 no row carries a date and no month header groups them: 38 rows over three months, two
  « PAUL » rows only told apart by amount.
- P2 « Actual spending » under every row; the salary row reads « Income · Income ».
- P2 At 390 five controls stand before the list: search, a `.*` regex toggle, « Filters »,
  « Category », « Period », then a full-width « Filter ». « Filters » and « Filter » are two things.
- P2 Pagination sits above the list only.
- P3 axe `aria-required-parent` (3) at 390.

**Budgets**, « am I over anywhere? », yes / yes.

- P2 « Spent this month €314.82 » beside the dashboard's « Expenses €401.22 » for the same month:
  the scope (budgeted categories only) is not said. Label it.
- P2 No period switcher.
- P3 At 390 a full-width « … » row per card, and the primary is an icon-only « + ».

**Reports**, « where did my money go? », partly / yes.

- P2 One fact said three or four times: the balance (KPI, Sankey « Left over », list « Left
  over »), the breakdown (cash flow, donut, top categories).
- P2 « vs Previous month (2026-11) » puts an ISO month in prose; « €0.00 vs » reads as a value.
- P2 « without a source filter » and « Spending by nature » (one bar at 100 %) carry nothing for a
  member.

**Net worth**, « what am I worth? », yes / yes.

- P2 Min/Max chart labels unreadable at 390; history points are targets under 24 px (5).
- P3 axe `nested-interactive` (1).

**Upcoming bills**, « what is still to pay? », yes / yes.

- P2 One figure, three horizons across screens: « this month », « next 30 days », « by month end ».
- P2 « UPCOMING » badge on every row under the « Upcoming » heading; « fixed · excluded from
  total », « UNCERTAIN », « CONFIRMED » unexplained.
- P2 Text under 12 px: 22 at 390 (tied with Settings), 29 at 1280, second only to Rules.

**Categories**, « fix a category », partly / partly.

- P1 Reachable from no navigation: only a link inside the transaction edit panel. On the page,
  both navigation bars highlight « Dashboard » (`+layout.svelte` falls back to `dashboard`).
- P2 Thirteen identical « nature » selects; « analytical nature » is jargon.
- P2 At 390 « Restore default categories » sits above « + New category ».
- P3 English « 0 transaction »: the plural is chosen with `n > 1`, the French rule
  (`categories/+page.svelte`). Pattern 10 lists every site.

**Rules**, « why did this get that category? » or « add a rule », no / partly.

- P1 About 160 predefined rules in one unpaged list, shown by default: 30 screens at 390,
  488 controls. Six controls before the first rule at 390.
- P1 No `h1`: the title is an `h2`, rendered twice (mobile and desktop trees).
- P2 Raw regex shown to members; « Nature: None » on every row; a red « Delete » on every row.
- P2 The subtitle is a specification (« Case- and accent-insensitive contains matching (or
  optional regex) »).

**Import**, « get my statement in », yes / yes. The one screen that already follows one question,
one action.

- P2 The primary is enabled with no file chosen; choosing a file and pressing import is two steps
  where choosing could be one.
- P3 « Home » (FR « Maison ») names a format to a member who never saw that name.

**Imports**, « did my last import work? », partly / partly.

- P3 Two import controls on one screen (« New import », « Import a statement »).
- P3 Copy says « CSV » while Import accepts CSV and XLSX.

**Settings**, « change one setting », partly / partly.

- P2 Fourteen headed sections in one page, 4.2 screens at 390; Tags is content, not a setting.
- P2 « Security status » shows system internals (« Authentication Local · active », « Environment
  Local ») above the member's own settings.
- P2 The tags note « A tag removed from its last transaction disappears on its own » was said twice
  in the empty state. **Fixed in this PR.**
- P3 Sessions expanded at 390, collapsed at 1280.

**Admin**, « add or reset a user », yes / yes.

- P2 « Created 12/03/2026 » in English reads as 12 March; everywhere else writes « Dec 3, 2026 ».
- P2 Navigation highlights « Dashboard » here too.
- P3 French: « USER » / « ADMIN » badges untranslated, « Panel admin ».
- P3 A full-width red « Halt AI » while AI is off.

**Login**, « let me in », yes / yes. Clean.

## Cross-screen patterns, for the shared bricks

Each is fixed once in `src/lib/components/ui/` and recorded in
`docs/reference/design-referential.md`, then reused by the family PRs.

1. **Navigation** (W0-2, #1272): Categories, Tags and Accounts are in no navigation, Admin only in
   the avatar menu; `/categories` and `/admin` highlight « Dashboard ». Hits Categories, Admin, Settings, Import.
2. **One figure, one label.** The upcoming outflow carries three labels on three screens; the
   period balance appears five times across Dashboard and Reports.
3. **One colour per category.** Groceries is orange on Transactions and Categories, indigo on
   Reports, green on a Budgets bar. Hits five screens. Categories also share colours (four blues,
   four greens).
4. **The « nature » vocabulary** reaches members on Dashboard, Transactions, Reports, Categories
   and Rules. Say what it changes, or hide it until asked.
5. **Three date formats**: `12/03/2026` (Admin), `2026-11` (Reports), `Dec 3, 2026` elsewhere.
6. **A full-width « … » row per card at 390** for a hidden menu: Budgets, Net worth, Categories,
   Rules, Admin. It doubles each card's height.
7. **Badges that repeat their section**: « UPCOMING » under Upcoming, « PREDEFINED » and « Active »
   on every rule, « Actual spending » on every transaction.
8. **Tiny uppercase labels** (11 px tracked caps) on every card header and badge: the bulk of
   « text under 12 px ». A readable label is 12 px sentence case.
9. **Two markup trees per page** (mobile and desktop): doubled `h1`, doubled HTML. Rules is
   863 KB.
10. **Plural chosen by `n > 1`**, the French rule, wrong for English zero. Sites at this commit
    (`rg -n '> 1\s*\?' src --glob '!*.spec.ts'`, then the multi-line ternaries): `categories/+page.svelte`
    (2), `settings/+page.svelte` (3), `columnDesignationBanner.ts` (2), `TransactionFocusOverlay.svelte`,
    `accountHint.ts`. `Intl.PluralRules` for the request's locale, in one helper, is the fix.

## Heuristics (assessment A, whole app, 0 to 4)

Visibility of status 2, match with the real world 2, control and freedom 3, consistency 2, error
prevention 2, recognition over recall 2, flexibility 2, minimalist design 2, error recovery n/a
(not captured), help 2. Verdict: restrained but generic; the strength is the honesty of the copy.

## The detector and the lint

`design-taste-frontend` `lint.mjs` over `src/routes` and `src/lib/components` (308 files): 179 FAIL,
41 WARN. Most FAILs are page rules an Operate screen keeps on purpose: hairlines (126) belong to
tables and form fields, and its app mode allows quiet borders. The ones that do apply here:
`h-screen` instead of `100dvh` (19), `transition-all` (6), shadows on resting elements (19), tiny
uppercase labels (pattern 8 above).

`impeccable detect` (assessment B), static: 169 advisory findings, all against the `DESIGN.md`
ramp and palette: `text-[11px]` (84), `[13px]` (25), `[10px]` (23), `[15px]` (18) and a tail. The
ramp has no 10, 11 or 13 step, so either the ramp gains a caption-small step or these sizes go.
In the browser (5 pages, both widths), two findings are real and axe did not report them:

- **P1 contrast**: `text-zinc-400` (#9f9fa9) on white is 2.6:1 against the 4.5:1 WCAG 2.2 AA
  floor. It is the inactive label of the bottom navigation on every page at 390, secondary lines
  on Transactions, and the Rules search placeholder. Belongs to W0-2, which redraws that bar.
- **P2 10 px text**: the « Predefined » badge (one per rule, 173 on Rules), « 1 nature », « USER ».

axe reported 0 contrast violations on the same pages: the detector measured what axe left as
« incomplete ». A clean axe run here is not a contrast verdict.

## Colour findings, ready for a dark theme

Dark mode joins wave 0 (System, Light, Dark, per browser like the primary-button look). So every
colour fix above lands as a role, never as another literal: secondary text, muted text, border,
surface, and one token per category colour, each with a light and a dark value. In practice:

- the contrast fix (`text-zinc-400`) becomes a muted-text role that passes 4.5:1 on both grounds;
- pattern 3 (one colour per category) becomes one category palette with a dark variant, read by
  every chart and dot;
- the two hex literals in `ui/RangeCalendar.svelte` (lines 421 and 428) and the `text-[Npx]`
  sizes off the ramp move onto roles before the dark values are written, or the dark theme
  inherits them unthemed.

## Order for the family PRs

1. Navigation (W0-2, #1272): patterns 1, and the Categories P1.
2. Errors (W0-3, #1273).
3. Transactions: the 390 date, the filter bar, « Actual spending ».
4. Dashboard and Reports together: patterns 2 and 4, the forecast headline.
5. Rules: paging, hidden predefined rules, `h1`, regex behind an advanced toggle.
6. Settings: sections as tabs, internals out of the first view.
7. Budgets, Upcoming bills, Net worth, Categories, Admin: patterns 3, 5, 6, 7.
