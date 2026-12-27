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
