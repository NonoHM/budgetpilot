// Canonical variants for form field styling across BudgetPilot.
//
// Component referential rule (single field template, all breakpoints):
// 44px height (h-11), 12px radius (rounded-xl), 1px zinc-200 border.
// Select.svelte / Combobox.svelte / MoneyInput.svelte carry the same values
// on their own base classes — change them together, never one alone.
//
//  inputBase      — modal and full-page forms
//  inputFilter    — filter bars / toolbars (same template; kept as a separate
//                   export so toolbar-specific tweaks stay one-line if ever needed)
//  inputTableMini — inline selects within table rows — px-2 py-1, the ONLY
//                   deliberate exception to the 44px rule (a full-height field
//                   would distort table row height)
//  inputSearchPill — standalone search-by-label fields (SearchBar.svelte)
//
// Compose with layout / modifier classes as needed:
//   class="{inputBase} w-full tabular-nums"
//   class="w-full {inputBase} pr-8 ..."  ← pr-X overrides the pr-3 from px-3 in Tailwind JIT

export const inputBase =
	'h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-400';

export const inputFilter = inputBase;

// Intentionally compact (px-2 py-1) for inline selects embedded in table rows
// where full-height fields would distort row height.
export const inputTableMini =
	'rounded-md border border-zinc-300 bg-white px-2 py-1 text-sm focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-400';

export const inputSearchPill = inputBase;

// Button height rule (referential): Button's own size scale (sm/md/lg) is
// padding-based and never lands on 44px (32/36/40px). Whenever a Button sits
// in the same row as a Select/Combobox/MoneyInput/SearchBar/inputBase field
// (filter bars, inline forms, action rows next to a period/date selector),
// use Button's size="field" (h-11, exact 44px match) instead of a local
// `class="h-11"` override — a prior per-page override (`h-11 ... lg:h-auto`)
// silently reverted to the wrong height at the lg breakpoint.

// Canonical top-level card shell: rounded-3xl (24px) on mobile, rounded-lg
// (8px) on desktop, single 1px zinc-200 border, never a box-shadow (cards are
// flat by design — no elevation styling). Padding stays at the call site
// since it varies (p-4, p-5, px-6 py-16, ...).
export const cardBase = 'rounded-3xl border border-zinc-200 bg-white lg:rounded-lg';

// One shell and one title for every app screen (#1295): the screens wrapped themselves in a
// `main` spelled four ways and titled themselves in text-xl or text-2xl, semibold or bold.
// `pageTitle.spec.ts` holds every screen to these two.
export const pageShell = 'min-h-dvh bg-zinc-50 px-4 py-8 text-zinc-950 sm:px-6 lg:px-8';
export const pageTitle = 'min-w-0 font-heading text-2xl font-bold wrap-break-word';

// The title of a card or a section of a screen, one step under `pageTitle`. The slight tracking
// opens the heading face, drawn for larger sizes.
export const sectionTitle =
	'min-w-0 font-heading text-[1.0625rem] font-bold wrap-break-word tracking-[0.012em]';

// The one table header (#332): a zinc-300 rule (rows use 100/200), no band, sentence case, 12 px
// semibold zinc-600, so the head stands apart from the body (owner 2026-12-05). Each <th> keeps its
// own padding and alignment; nothing in the head restyles the text. `tableHead.spec.ts` holds it.
export const tableHead = 'border-b border-zinc-300 text-left text-xs font-semibold text-zinc-600';

// One rule for a page header's actions (owner 2026-12-05, #1295): at 390 they sit under the title,
// each a 44 px worded button; the primary leads on its own row, secondaries share rows by two at
// equal width. A label never wraps: under 375 px the longer one takes more of the row, and two that no
// longer fit side by side (text set larger in the browser) take a row each. From lg they line up
// beside the title. `headerActions.testing.ts` holds it.
export const headerActions = 'flex flex-col gap-2 lg:flex-row lg:items-center';
export const headerActionPair =
	'flex flex-wrap gap-2 lg:flex-nowrap *:min-w-max *:flex-1 *:px-2 lg:*:flex-none lg:*:px-4';
export const headerAction = 'h-11 w-full lg:h-auto lg:w-auto';

/** One item of a row's « ⋮ » menu (upcoming bills, net worth accounts): 44 px tall. */
export const menuItem =
	'flex min-h-11 w-full items-center px-4 text-left text-sm font-semibold outline-none data-[highlighted]:bg-zinc-50';

// Shared hover/press transition token (component referential V2's final
// brick, see src/lib/motion.ts for the Dropdown/Tooltip/Modal/AlertBanner
// open/close timings): Button, IconButton, TapLink, ListCard. Falls back to
// an instant state change under prefers-reduced-motion instead of just
// slowing down.
export const transitionHover =
	'transition-colors duration-[120ms] ease-out motion-reduce:transition-none motion-reduce:duration-0';

/** What a press unfolds: it arrives from under what was pressed, and goes at once (#1979). */
export const reveal =
	'transition-[opacity,translate] duration-200 ease-[cubic-bezier(0.2,0,0,1)] starting:-translate-y-1 starting:opacity-0 motion-reduce:transition-none';

/** One choice of a `Select` or a `Combobox`: the height of a finger on a phone (#1819). */
export const listOption =
	'relative flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded px-3 py-1.5 text-sm text-zinc-700 outline-none select-none data-[highlighted]:bg-zinc-100 data-[highlighted]:text-zinc-900 data-[selected]:font-medium data-[selected]:text-zinc-900 lg:min-h-0';

/** A Bits UI list or menu opening and closing (`MOTION.popoverInMs`, `popoverOutMs`). */
export const popoverMotion =
	'data-[state=closed]:scale-95 data-[state=closed]:opacity-0 data-[state=closed]:transition-[opacity,transform] data-[state=closed]:duration-[120ms] data-[state=closed]:ease-in data-[state=open]:animate-[bp-popover-in_160ms_ease-out] motion-reduce:animate-none! motion-reduce:data-[state=closed]:transition-none!';

/** The navigation column and the page beside it, moving together (`MOTION.overlayInMs`). */
export const transitionColumn =
	'transition-[width,padding] duration-[250ms] ease-out motion-reduce:transition-none motion-reduce:duration-0';

// ---------------------------------------------------------------------------
// Referential V2 — three additions landed with the range-calendar chantier.
//
// These are RULES, not tokens, which is why they are prose here rather than
// exported strings: two of them govern components that carry no shared class
// (the calendar cell, the bottom sheet) and the third governs every breakpoint
// decision in the app. They are recorded here because this file is where the
// referential's rules already live in tracked code — the referential document
// itself is an external deliverable, cited by brick number.
//
// 1. NEW BRICK — Calendar cell.
//    Neither the radius brick nor the 44px brick described a 30px target in a
//    CONTINUOUS grid, which is why this had to be added rather than derived.
//    Eleven states (resting, today, start, end, in-range, candidate, candidate
//    edge, single day, outside month, unavailable, keyboard focus); two sizes,
//    30px for the mouse and 48px for the finger; bound radius 10 and 14; NO
//    hue at all — a date range is neither destructive nor overdue, and colour
//    in this product is reserved for those and for a tag's identity.
//    The strokes DO NOT SCALE between the sizes: candidate dashes stay 1px,
//    today's underline stays 2px, the focus ring stays 2+2px, and the gap
//    between cells stays 0 so the band reads as one segment. What grows is the
//    target, the radius and the digit. See `$lib/domain/rangeCalendar.ts`,
//    where the table and the strokes are one object precisely so this claim is
//    assertable whole.
//    Note for whoever revisits it: the design justifies the radii as "one third
//    of the cell", which is true at 30/10 and false at 48/14 (48/3 is 16). The
//    FIGURES are normative; the sentence is not.
//    Where: Période in the filter bar, both /reports periods, any future date.
//
// 2. NEW RULE — Sheet footer.
//    In a sheet, the primary action NEVER scrolls. It lives in a sticky footer
//    outside the scrolling zone, including when the virtual keyboard shrinks
//    the sheet. Consequence: no sheet is ever sized to "just fit" on some phone
//    model, and reaching the validation never depends on remaining height. A
//    sheet that fits on one handset breaks on the next one.
//
// 3. PRECEDENCE CLAUSE — the 44px floor.
//    At the mobile breakpoint, the 44px floor beats any smaller desktop value,
//    with no exception negotiable screen by screen. The 44px brick set the
//    number without saying who wins a conflict, which is what let three
//    triggers ship at 40px and one at 36px. Corollary, and it is the operative
//    half: a smaller desktop value is not a precedent, it is a value that has
//    not been brought down yet.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Planche 5a — the pressed state, for the eight tones, plus its timing rule.
//
// Registered here for the same reason the V2 clauses above are: this file is where the
// referential's rules already live in tracked code. The rule itself and the three clauses that
// keep it from becoming "one more state" are in `$lib/press.ts`, next to the mechanism that
// enforces them. `docs/reference/design-referential.md` is the index that points at both.
//
// **The referential defines a pressed state for NO tone**, having never written a surface without
// hover. On such a surface a control that does not light up under the finger is presumed dead.
//
// TWO NEW TINTS AND ONE NEW RULE. Everything else already existed and is moved from hover onto the
// press rather than revalidated:
//
//   press-neutral   #f4f4f5   EXISTS (zinc-100)          neutral fills, list rows, checkbox rows
//   press-danger    #fff1f2 / `negative`
//                             EXISTS (the hover pair, 4.65:1, held by themeRamp.spec.ts)
//   rose-800        #9f1239   ADDITION                   filled-rose pressed, TapLink danger
//                                                        pressed. White on it 7.6:1, it on
//                                                        white 6.8:1.
//   press-inset     inset 0 2px 6px rgba(0,0,0,.35)
//                             ADDITION                   a fill cannot lighten without changing
//                                                        tone, so it presses by sinking. NO
//                                                        transform: this survives
//                                                        prefers-reduced-motion, which neutralises
//                                                        transforms but not a colour.
//   press-timing    0 ms in / 120 ms out / 120 ms floor
//                             ADDITION (a rule)          replaces the symmetric 120 ms on press.
//
// CONSIDERED AND REJECTED, both recorded because both are one line and will be proposed again:
//
//   A universal `opacity: .7`. One line for the whole product, and that is its only merit. On a
//   zinc-700 glyph it cuts contrast at the exact moment the user is looking for a confirmation, so
//   the acknowledgement would be paid for in legibility; on a black fill it is invisible.
//
//   `scale(.97)` on press. Kept for nothing except, in spirit, the fills. On a full-width row a
//   scale shifts text by a readable amount, which reads as a rendering fault. On the fills the
//   inset shadow does the same job without moving a pixel of text, and it survives
//   prefers-reduced-motion.
//
// THE CALENDAR CELL IS THE ONE TONE WHERE zinc-100 IS ALREADY TAKEN ("in range"), so its press
// drops one step to zinc-200 to stay distinct from the eleven states already registered in the V2
// additions above.
//
// WHERE IT APPLIES: every activable control in the product, mobile and desktop. The press is not a
// compensation for touch, it is the return of a press, and a mouse presses too. Hover stays what
// it is.
// ---------------------------------------------------------------------------

/**
 * The surface half alone: zinc-100 and nothing else.
 *
 * For a container whose children carry their own colours (a ListCard row, whose subline is
 * explicitly zinc-500), where forcing an inherited zinc-900 would say something about the text
 * rather than about the press.
 */
export const pressSurface = 'data-[pressed]:bg-zinc-100';

/** Neutral fills, checkbox and switch rows: brique 1's hover pair moved onto the press. */
export const pressNeutral = `${pressSurface} data-[pressed]:text-zinc-900`;

/** IconButton danger: `negative` on its own tint, 4.65:1, as on hover. */
export const pressDanger = 'data-[pressed]:bg-rose-50 data-[pressed]:text-negative';

/**
 * The sinking, on its own.
 *
 * A fill cannot lighten without changing tone, so it presses by being pushed in. NOT a transform:
 * `prefers-reduced-motion` neutralises transforms and does not neutralise a shadow, so this is the
 * form that still answers a press for a reader who asked for less motion.
 *
 * Exported separately because one fill in the product has no registered pressed pair: the
 * `positive` emerald button is not one of the plate's eight tones. It sinks and keeps its hue
 * rather than being given an emerald-800 nobody has measured. See the gap table in
 * `docs/reference/design-referential.md`.
 */
export const pressInset = 'data-[pressed]:shadow-[inset_0_2px_6px_rgba(0,0,0,0.35)]';

/**
 * The primary press: the `--color-primary-pressed` token, lime-500 #84cc16 under the zinc-800 label
 * (7.54:1, #1223) or black under white in the classic look (21:1, #1237). See `layout.css`.
 */
export const pressPrimary = `data-[pressed]:bg-primary-pressed ${pressInset}`;

/**
 * The only new tint of the plate: rose-800 (the plate's #9f1239, now Tailwind's own step so the dark
 * theme turns it over, #1462), the destructive confirmation's primary.
 */
export const pressFilledRose = `data-[pressed]:bg-rose-800 ${pressInset}`;

/**
 * Brique 4 forbids a TapLink any fill and any border, so its press cannot be a surface. It is the
 * underline the brick removed from the resting state, handed back on the press where it is
 * transient. A stroke, not a tint.
 */
export const pressUnderline = 'data-[pressed]:underline data-[pressed]:underline-offset-2';

/** The same stroke in rose-800, so the darkening is perceptible against `negative`. */
export const pressUnderlineDanger = `${pressUnderline} data-[pressed]:text-rose-800`;

/** The calendar cell, one step down because zinc-100 already means "in range". */
export const pressCalendarCell = 'data-[pressed]:bg-zinc-200';

/**
 * The timing rule in CSS: entry carries NO transition, exit keeps `transitionHover`'s 120 ms
 * ease-out. Compose AFTER `transitionHover` so the pressed variant wins the cascade. The 120 ms
 * minimum display and the pointercancel path cannot be expressed here and live in `$lib/press.ts`.
 */
export const pressTransition = 'data-[pressed]:transition-none';

/**
 * One answer of a full-screen question (`AmountSignStep`, `DateReadingStep`). White at rest
 * whatever the answer in force, so the tint always means « under the pointer ».
 */
export const answerCard = `flex min-h-[88px] flex-col items-start justify-center gap-1 rounded-[14px] border-[1.5px] border-zinc-900 bg-white px-4 py-3 text-left hover:bg-zinc-100 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 focus-visible:outline-none ${transitionHover} ${pressTransition} ${pressSurface} ${pressInset}`;

/** A link of the line above a page's title: `BackLink`, and each part of `PageTrail`. */
export const trailLink = `inline-flex min-h-11 min-w-11 items-center rounded-lg text-sm font-medium text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-500 focus-visible:outline-none ${transitionHover} ${pressTransition} ${pressNeutral}`;

/**
 * An amount field while the amounts are hidden (#1826): the same four dots until the member goes into
 * it, drawn in layout.css. The value is untouched, so the form sends the same thing.
 */
export const hiddenField = 'hidden-amount-field';

/** A radio as a tile, for every choice of Settings > Appearance: the rows read as one family. */
export const choiceTile =
	'flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-700 transition-colors hover:border-zinc-300 has-checked:border-zinc-900 has-checked:text-zinc-950 has-checked:ring-1 has-checked:ring-zinc-900 has-checked:hover:border-zinc-900 has-focus-visible:ring-2 has-focus-visible:ring-zinc-900 has-focus-visible:ring-offset-2';
