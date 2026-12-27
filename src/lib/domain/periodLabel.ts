import { formatMonthLabel } from './dateFormat';
import { PERIOD_FLOOR } from './periodPresets';

/**
 * The Période trigger's value slot, and the ladder that keeps it honest.
 *
 * Période is the only dimension of the filter bar whose value is COMPOSITE, and that is why it is
 * exempt from the bar's ellipsis convention. "3 mars 2026 → 12 ju…" is not a shortened value, it is
 * a DIFFERENT period, and nothing on screen tells the reader which one is real. An atomic value
 * cannot lie by being cut; a range can. So instead of truncating, this steps DOWN a ladder of
 * formats.
 *
 * THE RULE, and it is a CORRECTION of how the design deliverable phrases it:
 *
 *     Render the SHORTEST form that remains TRUE. Descend further only if that still exceeds
 *     PERIOD_VALUE_MAX_PX.
 *
 * The design's section 5a justifies the first step by width instead — it shows
 * "3 mars 2026 → 12 juin 2026" at "238 px, refusé" and drops to "3 mars → 12 juin" at "154 px,
 * retenu". Those figures come from the mockup's own, larger type scale. MEASURED in this app, in a
 * real browser, inside a real trigger's value span at 14px: that same string is **188.5px**, which
 * FITS under the 206px cap. If width were really the trigger, rung 1 would always be retained and
 * rungs 2 onward would never fire — which is plainly not what section 5b draws.
 *
 * So the design drew the outcome it wanted and justified it afterwards by a width that does not
 * hold at the real type size. The outcome is the intent; the mechanism is restated here rather
 * than patched. A future session re-measuring and finding 188.5px must NOT conclude the ladder is
 * broken.
 *
 * The 206px cap remains a real constraint — it is simply no longer what moves rung 1 to rung 2. It
 * is what moves a long-month range down to the numeric rung, and it is why the numeric rung exists
 * at all.
 */
export const PERIOD_VALUE_MAX_PX = 206;

export type PeriodRung =
	| 'preset'
	| 'long'
	| 'longNoYear'
	| 'numeric'
	| 'yearsOnly'
	| 'custom'
	| 'openStart'
	| 'openEnd'
	| 'invalid';

export interface PeriodLabel {
	/** What the trigger renders. */
	text: string;
	/** The full unabridged form. `aria-label` carries this whatever `text` says. */
	full: string;
	rung: PeriodRung;
	/** True when a Tooltip and the dotted underline are required. */
	shortened: boolean;
}

export interface PeriodCopy {
	openStart: (formattedDate: string) => string;
	openEnd: (formattedDate: string) => string;
	custom: string;
	invalid: string;
	/** The all-time preset's own label, « Toujours »: what a range from the floor to today IS. */
	allTime: string;
}

/**
 * Per-character advance widths for the trigger's value slot: Stack Sans Text at `text-sm` (14px, at
 * the face's 94 % size-adjust) with `tabular-nums`, read from the font file. Each is the larger of
 * the exact advance and that advance rounded to a whole pixel, which is how a browser with font
 * hinting lays a glyph out: a digit is 8.686 on one screen and 9 on another.
 *
 * Any character NOT in this table falls back to 14px in `estimateValueWidthPx` below, wider than
 * every letter here, so an unforeseen character over-estimates rather than under-estimates.
 *
 * The whole safety argument for this estimator is that it over-estimates: the design forbids the
 * ellipsis that would otherwise enforce the 206px cap in CSS, so an under-estimate overflows the
 * cap silently and reintroduces exactly the lie the shortening ladder exists to prevent. An
 * over-estimate only costs one rung dropped early, which is merely less pretty.
 * `periodLabel.svelte.spec.ts` holds the table to the rendered font, on both sides.
 */
const CHAR_PX_MEASURED: Record<string, number> = {
	' ': 4,
	"'": 3,
	'-': 6,
	'.': 3,
	'/': 5.067,
	'0': 9,
	'1': 9,
	'2': 9,
	'3': 9,
	'4': 9,
	'5': 9,
	'6': 9,
	'7': 9,
	'8': 9,
	'9': 9,
	A: 9,
	B: 8.449,
	C: 10,
	D: 9.173,
	E: 8.093,
	F: 8,
	G: 10,
	H: 9.186,
	I: 3.277,
	J: 5,
	K: 9,
	L: 7,
	M: 11,
	N: 9.08,
	O: 10.291,
	P: 9,
	Q: 10.291,
	R: 9,
	S: 9,
	T: 8.238,
	U: 9,
	V: 9,
	W: 13.121,
	X: 9,
	Y: 8.317,
	Z: 8.225,
	a: 8,
	b: 9,
	c: 8.343,
	d: 9,
	e: 8.278,
	f: 5.211,
	g: 9,
	h: 8.001,
	i: 3.316,
	j: 4,
	k: 7.225,
	l: 3.145,
	m: 12,
	n: 8,
	o: 9,
	p: 9,
	q: 9,
	r: 5.159,
	s: 7.277,
	t: 5.264,
	u: 8,
	v: 8,
	w: 11,
	x: 7.37,
	y: 8,
	z: 7,
	à: 8,
	ç: 8.343,
	è: 8.278,
	é: 8.278,
	ê: 8.278,
	ï: 3.145,
	ô: 9,
	û: 8,
	'→': 11
};

/** Fallback for any character absent from {@link CHAR_PX_MEASURED}: the widest glyph measured. */
const FALLBACK_CHAR_PX = 14;

export function estimateValueWidthPx(text: string): number {
	let total = 0;
	for (const char of text) {
		total += CHAR_PX_MEASURED[char] ?? FALLBACK_CHAR_PX;
	}
	return total;
}

/**
 * THE YEAR-DROP RULE, named so it can be cited and tested on its own.
 *
 * The year is dropped ONLY when both endpoints share it. On a cross-year range it stays, always,
 * whatever the width budget says — because "24/12/2025 → 03/01/2026" shortened to "24/12 → 03/01"
 * reads as ten days inside one year, which is precisely the falsehood the ladder exists to prevent.
 * Shortening that reintroduces the lie is not shortening, it is corruption. This is a hard gate on
 * the `longNoYear` rung, not a consequence of the formatting: if it is ever removed, the ladder
 * silently starts producing false periods and every other test still passes.
 */
export function bothDatesShareYear(from: string, to: string): boolean {
	if (!from || !to) return false;
	return from.slice(0, 4) === to.slice(0, 4);
}

function atUtcMidnight(iso: string): Date {
	return new Date(`${iso}T00:00:00.000Z`);
}

function longDate(iso: string, locale: string, withYear: boolean): string {
	return atUtcMidnight(iso).toLocaleDateString(locale, {
		day: 'numeric',
		month: 'long',
		year: withYear ? 'numeric' : undefined,
		timeZone: 'UTC'
	});
}

function numericDate(iso: string, locale: string): string {
	return atUtcMidnight(iso).toLocaleDateString(locale, {
		day: '2-digit',
		month: '2-digit',
		year: '2-digit',
		timeZone: 'UTC'
	});
}

function isFirstOfMonth(iso: string): boolean {
	return iso.slice(8, 10) === '01';
}

function isLastOfMonth(iso: string): boolean {
	const date = atUtcMidnight(iso);
	const next = new Date(date.getTime() + 86_400_000);
	return next.getUTCMonth() !== date.getUTCMonth();
}

function fits(text: string): boolean {
	return estimateValueWidthPx(text) <= PERIOD_VALUE_MAX_PX;
}

export function formatPeriodLabel(input: {
	from: string;
	to: string;
	invalid: boolean;
	locale: string;
	allowCustomRung: boolean;
	/** Today, so a range from the floor to today can be named as the all-time preset it is. */
	todayIso: string;
	copy: PeriodCopy;
}): PeriodLabel {
	const { to, invalid, locale, allowCustomRung, todayIso, copy } = input;

	if (invalid) {
		return { text: copy.invalid, full: copy.invalid, rung: 'invalid', shortened: false };
	}

	// #758: `PERIOD_FLOOR` is an INTERNAL bound, the start the all-time query needs, never a date
	// the reader chose. It is read as no start at all, so it is never printed: from the floor to
	// today is « Toujours », the preset's own label, and from the floor to another day is the
	// open-end rung below. It printed « 1 janvier 1970 → … » while the floor was the epoch.
	if (input.from === PERIOD_FLOOR && to === todayIso) {
		return { text: copy.allTime, full: copy.allTime, rung: 'preset', shortened: false };
	}
	const from = input.from === PERIOD_FLOOR ? '' : input.from;

	// One open end: the design requires the WORD, never a one-sided arrow. An arrow missing one of
	// its two ends reads as a truncated range, which is the same lie by a different route.
	if (from && !to) {
		const full = copy.openStart(longDate(from, locale, true));
		const short = copy.openStart(longDate(from, locale, false));
		const text = fits(full) ? full : short;
		return { text, full, rung: 'openStart', shortened: text !== full };
	}
	if (!from && to) {
		const full = copy.openEnd(longDate(to, locale, true));
		const short = copy.openEnd(longDate(to, locale, false));
		const text = fits(full) ? full : short;
		return { text, full, rung: 'openEnd', shortened: text !== full };
	}
	if (!from && !to) {
		return { text: '', full: '', rung: 'preset', shortened: false };
	}

	const full = `${longDate(from, locale, true)} → ${longDate(to, locale, true)}`;

	// A whole calendar month is a preset, not a range: it is what the user picked and what they
	// should read back. Checked before the ladder, because "juin 2026" is shorter AND truer than
	// any rung of "1 juin → 30 juin".
	if (
		bothDatesShareYear(from, to) &&
		from.slice(5, 7) === to.slice(5, 7) &&
		isFirstOfMonth(from) &&
		isLastOfMonth(to)
	) {
		const text = formatMonthLabel(from.slice(0, 7), locale);
		return { text, full, rung: 'preset', shortened: text !== full };
	}

	/**
	 * The candidate list IS the rule: entry 0 is the shortest form that is still true for THIS
	 * range's shape, and everything after it is the width descent.
	 *
	 * Which head the list gets is a question about TRUTH, never about pixels:
	 *  - a whole-year multi-year span is most honestly said as "2024 → 2026";
	 *  - a same-year range may drop the year, because both endpoints carry it;
	 *  - a cross-year range may NOT, so its shortest true form is the long one WITH both years.
	 *
	 * Ordering `numeric` after the head rather than before it is what keeps the numeric rung a
	 * DESCENT rung. It is a fixed width — "dd/mm/yy → dd/mm/yy" is always 20 tabular characters,
	 * ~146.85px — so it always fits, and putting it first would make it the permanent answer and
	 * every human-readable rung dead code.
	 */
	const numeric = {
		rung: 'numeric' as const,
		text: `${numericDate(from, locale)} → ${numericDate(to, locale)}`
	};

	// Whole calendar years only. "2024 → 2026" for a span that starts mid-March would be a claim
	// about January that the filter does not make.
	// `slice(5)`, not `slice(4)`: on "2024-01-01" index 4 is the hyphen, so the month-day tail is
	// "01-01". Written as `'-01-01'` this condition is false for EVERY input and the rung silently
	// never fires — which is how it was first shipped, and why the multi-year test below asserts the
	// rung by name rather than merely asserting "some rung was chosen".
	const isWholeYearSpan =
		!bothDatesShareYear(from, to) && from.slice(5) === '01-01' && to.slice(5) === '12-31';

	let head: { rung: PeriodRung; text: string };
	if (isWholeYearSpan) {
		head = { rung: 'yearsOnly', text: `${from.slice(0, 4)} → ${to.slice(0, 4)}` };
	} else if (bothDatesShareYear(from, to)) {
		// THE YEAR-DROP RUNG, gated on the named rule and on nothing else. Not on width: a same-year
		// range drops its redundant year whether or not the long form would have fitted.
		head = {
			rung: 'longNoYear',
			text: `${longDate(from, locale, false)} → ${longDate(to, locale, false)}`
		};
	} else {
		// Cross-year. The year stays on BOTH sides, regardless of available space — "24/12/2025 →
		// 03/01/2026" rendered as "24 décembre → 3 janvier" reads as ten days inside one year.
		head = { rung: 'long', text: full };
	}

	const candidates: Array<{ rung: PeriodRung; text: string }> = [head, numeric];

	for (const candidate of candidates) {
		if (fits(candidate.text)) {
			return {
				text: candidate.text,
				full,
				rung: candidate.rung,
				shortened: candidate.text !== full
			};
		}
	}

	// Last resort, desktop only: touch has no hover, so a Tooltip is not recoverable and a value
	// that names no dates at all would be unreadable at 390. The mobile ladder therefore stops at
	// the numeric rung, which is still a real range.
	//
	// Unreachable under today's measurements, and deliberately kept: `numeric` is fixed-width and
	// always fits, so nothing ever falls past it. It is the design's fifth rung and it becomes
	// reachable again the moment the numeric format, the font or the cap changes. A test asserts it
	// is what a caller gets when the numeric rung is forced not to fit, so it is covered rather
	// than merely present.
	if (allowCustomRung) {
		return { text: copy.custom, full, rung: 'custom', shortened: true };
	}
	return { text: numeric.text, full, rung: 'numeric', shortened: numeric.text !== full };
}
