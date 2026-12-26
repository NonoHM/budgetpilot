import { describe, expect, it } from 'vitest';
import {
	BROWSER_NAMES,
	OS_NAMES,
	deviceFromUserAgent,
	deviceKind,
	readDevice
} from './sessionDevice';

/**
 * #1640. Every browser names the ones it descends from in its user agent, so each row below fails
 * when its own token is tested after the one it imitates: the ORDER is what this table asserts.
 */
const CASES: [label: string, userAgent: string, browser: string | null, os: string | null][] = [
	[
		'Firefox, Linux',
		'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
		'firefox',
		'linux'
	],
	[
		'Chrome, Windows',
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
		'chrome',
		'windows'
	],
	[
		'Edge, Windows: also says Chrome and Safari',
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
		'edge',
		'windows'
	],
	[
		'Opera, macOS: also says Chrome and Safari',
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 OPR/125.0.0.0',
		'opera',
		'macos'
	],
	[
		'Safari, macOS',
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
		'safari',
		'macos'
	],
	[
		'Safari, iPhone: also says Mac OS X',
		'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
		'safari',
		'ios'
	],
	[
		'Chrome, iPhone: no Chrome/ token',
		'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1',
		'chrome',
		'ios'
	],
	[
		'Firefox, iPhone: no Firefox/ token',
		'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/146.0 Mobile/15E148 Safari/605.1.15',
		'firefox',
		'ios'
	],
	[
		'Edge, iPhone',
		'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/143.0.0.0 Mobile/15E148 Safari/605.1.15',
		'edge',
		'ios'
	],
	[
		'Edge, Android',
		'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0',
		'edge',
		'android'
	],
	[
		'Chrome, Android: also says Linux',
		'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
		'chrome',
		'android'
	],
	[
		'Samsung Internet, Android: also says Chrome',
		'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
		'samsung',
		'android'
	],
	[
		'Chrome, ChromeOS',
		'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
		'chrome',
		'chromeos'
	],
	['a script', 'curl/8.17.0', null, null],
	['markup', '<script>alert(1)</script>', null, null],
	['empty', '', null, null]
];

describe('deviceFromUserAgent', () => {
	it.each(CASES)('%s', (_label, userAgent, browser, os) => {
		expect.assertions(1);
		expect(deviceFromUserAgent(userAgent)).toEqual({ browser, os });
	});

	it('no header at all identifies nothing', () => {
		expect.assertions(1);
		expect(deviceFromUserAgent(null)).toEqual({ browser: null, os: null });
	});

	it('the table above reaches every browser and system the label can name', () => {
		expect.assertions(2);
		expect(new Set(CASES.map((c) => c[2]).filter(Boolean))).toEqual(
			new Set(Object.keys(BROWSER_NAMES))
		);
		expect(new Set(CASES.map((c) => c[3]).filter(Boolean))).toEqual(new Set(Object.keys(OS_NAMES)));
	});
});

describe('readDevice, a stored row', () => {
	it('keeps a known pair, and reads anything outside the sets as not identified', () => {
		expect.assertions(4);
		expect(readDevice({ browser: 'firefox', os: 'linux' })).toEqual({
			browser: 'firefox',
			os: 'linux'
		});
		expect(readDevice({ browser: 'a-later-browser', os: 'linux' })).toEqual({
			browser: null,
			os: 'linux'
		});
		// An inherited property name is not a member of the set.
		expect(readDevice({ browser: 'constructor', os: 'toString' })).toEqual({
			browser: null,
			os: null
		});
		expect(readDevice({ browser: null, os: null })).toEqual({ browser: null, os: null });
	});
});

describe('deviceKind', () => {
	it('is a phone for the phone systems, a computer for the others, unknown for none', () => {
		expect.assertions(2);
		expect(
			Object.fromEntries(
				(Object.keys(OS_NAMES) as (keyof typeof OS_NAMES)[]).map((os) => [os, deviceKind(os)])
			)
		).toEqual({
			ios: 'phone',
			android: 'phone',
			windows: 'computer',
			macos: 'computer',
			chromeos: 'computer',
			linux: 'computer'
		});
		expect(deviceKind(null)).toBe('unknown');
	});
});
