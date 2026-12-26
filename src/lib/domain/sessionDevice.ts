/**
 * THE COARSE DEVICE LABEL OF A SESSION (#1640): a browser and a system from two closed sets, read
 * once from the sign-in's user agent, which is then dropped: never stored, never logged. A hint for
 * the member to recognise a session by, and nothing else: a client chooses its user agent, so no
 * check may decide on it. Null means not identified.
 */
export const BROWSER_NAMES = {
	edge: 'Edge',
	opera: 'Opera',
	samsung: 'Samsung Internet',
	firefox: 'Firefox',
	chrome: 'Chrome',
	safari: 'Safari'
} as const;
export const OS_NAMES = {
	ios: 'iOS',
	android: 'Android',
	windows: 'Windows',
	chromeos: 'ChromeOS',
	macos: 'macOS',
	linux: 'Linux'
} as const;

export type Browser = keyof typeof BROWSER_NAMES;
export type Os = keyof typeof OS_NAMES;
export type SessionDevice = { browser: Browser | null; os: Os | null };

/**
 * First match wins, so the order is the rule: Edge, Opera and Samsung Internet also say Chrome,
 * Chrome also says Safari, an iPhone also says Mac OS X and Android also says Linux. An iPad whose
 * Safari asks for desktop sites sends a Mac's user agent and reads as macOS.
 */
const BROWSER_TOKENS: [Browser, string[]][] = [
	['edge', ['Edg/', 'EdgA/', 'EdgiOS/']],
	['opera', ['OPR/', 'OPT/']],
	['samsung', ['SamsungBrowser/']],
	['firefox', ['Firefox/', 'FxiOS/']],
	['chrome', ['Chrome/', 'CriOS/']],
	['safari', ['Safari/']]
];
const OS_TOKENS: [Os, string[]][] = [
	['ios', ['iPhone', 'iPad', 'iPod']],
	['android', ['Android']],
	['windows', ['Windows NT']],
	['chromeos', ['CrOS']],
	['macos', ['Macintosh']],
	['linux', ['Linux']]
];

function firstMatch<T>(tokens: [T, string[]][], userAgent: string): T | null {
	return tokens.find(([, marks]) => marks.some((mark) => userAgent.includes(mark)))?.[0] ?? null;
}

export function deviceFromUserAgent(userAgent: string | null): SessionDevice {
	return {
		browser: firstMatch(BROWSER_TOKENS, userAgent ?? ''),
		os: firstMatch(OS_TOKENS, userAgent ?? '')
	};
}

/** A stored row, read back: a value outside the sets (a later version's) is not identified. */
export function readDevice(row: { browser: string | null; os: string | null }): SessionDevice {
	return {
		browser:
			row.browser && Object.hasOwn(BROWSER_NAMES, row.browser) ? (row.browser as Browser) : null,
		os: row.os && Object.hasOwn(OS_NAMES, row.os) ? (row.os as Os) : null
	};
}

/** The glyph a session gets: an unidentified system is drawn as neither a phone nor a computer. */
export function deviceKind(os: Os | null): 'phone' | 'computer' | 'unknown' {
	if (!os) return 'unknown';
	return os === 'ios' || os === 'android' ? 'phone' : 'computer';
}
