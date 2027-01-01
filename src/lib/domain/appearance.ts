/**
 * Settings > Appearance (#1237). The look of the primary action, a closed list: `lime` is the
 * brand's colour (#1223) and the default, `classic` is the ink fill with a white label it replaced.
 * The tokens each look paints are in `src/routes/layout.css`; this list is the only thing the
 * server accepts, from the cookie or from the form.
 */
export const PRIMARY_LOOKS = ['lime', 'classic'] as const;

export type PrimaryLook = (typeof PRIMARY_LOOKS)[number];

export const DEFAULT_PRIMARY_LOOK: PrimaryLook = 'lime';

export function isPrimaryLook(raw: unknown): raw is PrimaryLook {
	return (PRIMARY_LOOKS as readonly unknown[]).includes(raw);
}

/** A value the browser posted is a claim: anything outside the list is the default. */
export function parsePrimaryLook(raw: unknown): PrimaryLook {
	return isPrimaryLook(raw) ? raw : DEFAULT_PRIMARY_LOOK;
}

/** `#rrggbb`, and nothing else: it is written into the page, in a `style` attribute (#2052). */
export type HexColor = `#${string}`;

export function isHexColor(raw: unknown): raw is HexColor {
	return typeof raw === 'string' && /^#[0-9a-f]{6}$/.test(raw);
}

/** A colour as a person types or pastes it: with or without its `#`, short or long. */
export function parseHexColor(typed: string): HexColor | null {
	const code = typed.trim().toLowerCase().replace(/^#/, '');
	const long = code.length === 3 ? code.replace(/./g, '$&$&') : code;
	return isHexColor(`#${long}`) ? `#${long}` : null;
}

/**
 * Settings > Appearance > Income and success (#2052). The colours are in `src/routes/layout.css`,
 * under `data-gain`. The server accepts a name of this list, or a colour of the member's own.
 */
export const GAIN_COLORS = ['green', 'blue', 'violet'] as const;

export type GainColor = (typeof GAIN_COLORS)[number] | HexColor;

export const DEFAULT_GAIN_COLOR: GainColor = 'green';

export function isGainColor(raw: unknown): raw is GainColor {
	return (GAIN_COLORS as readonly unknown[]).includes(raw) || isHexColor(raw);
}

/** A value the browser posted is a claim: anything outside the list is the default. */
export function parseGainColor(raw: unknown): GainColor {
	return isGainColor(raw) ? raw : DEFAULT_GAIN_COLOR;
}

/** Settings > Appearance > Expenses (#2052), under `data-expense`. An error stays red whatever it is. */
export const EXPENSE_COLORS = ['red', 'plum', 'neutral'] as const;

export type ExpenseColor = (typeof EXPENSE_COLORS)[number] | HexColor;

export const DEFAULT_EXPENSE_COLOR: ExpenseColor = 'red';

export function isExpenseColor(raw: unknown): raw is ExpenseColor {
	return (EXPENSE_COLORS as readonly unknown[]).includes(raw) || isHexColor(raw);
}

/** A value the browser posted is a claim: anything outside the list is the default. */
export function parseExpenseColor(raw: unknown): ExpenseColor {
	return isExpenseColor(raw) ? raw : DEFAULT_EXPENSE_COLOR;
}

/** What a member's own colour starts from, before the first choice. */
export const FIRST_CUSTOM = { gain: '#0f766e', expense: '#c2410c' } as const;

/** What <html> carries: the name `layout.css` paints, `custom` for the member's own colour. */
export function colorName<T extends string>(color: T | HexColor): T | 'custom' {
	return isHexColor(color) ? 'custom' : (color as T);
}

/** The `style` of <html>: each colour of the member's own, which `layout.css` keeps readable. */
export function customColors(gain: GainColor, expense: ExpenseColor): string {
	return Object.entries({ gain, expense })
		.filter(([, color]) => isHexColor(color))
		.map(([kind, color]) => `--${kind}:${color}`)
		.join(';');
}

/**
 * Settings > Appearance > Theme (#1462). `system` follows the operating system's
 * `prefers-color-scheme`, live; `light` and `dark` pin one. The colours each paints are in
 * `src/routes/layout.css`; like the look above, this list is all the server accepts.
 */
export const THEMES = ['system', 'light', 'dark'] as const;

export type Theme = (typeof THEMES)[number];

export const DEFAULT_THEME: Theme = 'system';

export function isTheme(raw: unknown): raw is Theme {
	return (THEMES as readonly unknown[]).includes(raw);
}

/** A value the browser posted is a claim: anything outside the list is the default. */
export function parseTheme(raw: unknown): Theme {
	return isTheme(raw) ? raw : DEFAULT_THEME;
}

/**
 * The ground behind a phone's status bar once the app is installed (#1191): `zinc-50` of
 * `src/routes/layout.css` in each theme, as hex because a `theme-color` meta reads no token.
 */
export const THEME_COLORS = { light: '#fafafa', dark: '#09090b' } as const;

/** The `media` of the light and dark `theme-color` metas: a pinned theme ignores the phone's. */
export function themeColorMedia(theme: Theme): Record<keyof typeof THEME_COLORS, string> {
	if (theme === 'system') {
		return { light: '(prefers-color-scheme: light)', dark: '(prefers-color-scheme: dark)' };
	}
	return { light: 'not all', dark: 'not all', [theme]: 'all' };
}
