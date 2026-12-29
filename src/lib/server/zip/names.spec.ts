import { describe, expect, it } from 'vitest';
import { archiveNames } from './names';

// ASVS v5.0.0-5.4.2.
describe('archiveNames', () => {
	it.each([
		['../../etc/passwd', '-..-etc-passwd.qif'],
		['C:\\Windows', 'C-Windows.qif'],
		['Joint <a|b>?"*', 'Joint -a-b-.qif'],
		['line\nbreak\u202egnp', 'line-break-gnp.qif'],
		['  .hidden. ', 'hidden.qif'],
		['Épargne d’Anaïs', 'Épargne d’Anaïs.qif'],
		['', 'account.qif'],
		['..', 'account.qif'],
		['con', 'account-con.qif'],
		['Con.2026', 'account-Con.2026.qif'],
		['Conseil', 'Conseil.qif'],
		['😀'.repeat(80), `${'😀'.repeat(60)}.qif`]
	])('makes %j a file name', (name, file) => {
		expect(archiveNames([{ name, extension: 'qif' }], 'account')).toEqual([file]);
	});

	it('gives no two files the same name, on a disk that ignores case and accents either', () => {
		const files = ['Joint', 'joint', 'Jôint', 'Joint (2)'].map((name) => ({
			name,
			extension: 'ofx'
		}));
		expect(archiveNames(files, 'account')).toEqual([
			'Joint.ofx',
			'joint (2).ofx',
			'Jôint (3).ofx',
			'Joint (2) (2).ofx'
		]);
	});

	it('names thousands of files alike, or one with a very long name, without holding the server', () => {
		const started = performance.now();
		const same = Array.from({ length: 5000 }, () => ({ name: 'Shop', extension: 'pdf' }));
		expect(archiveNames(same, 'receipt').at(-1)).toBe('Shop (5000).pdf');
		const spelt = Array.from({ length: 5000 }, (_, n) => ({
			name: Array.from('shopshopshopshop', (c, i) => ((n >> i) & 1 ? c.toUpperCase() : c)).join(''),
			extension: 'pdf'
		}));
		expect(new Set(archiveNames(spelt, 'receipt').map((name) => name.toLowerCase())).size).toBe(
			5000
		);
		// `normalize` is quadratic on accents it has to put in order.
		const long = [{ name: `e${'\u0301\u0316'.repeat(100_000)}`, extension: 'pdf' }];
		expect(archiveNames(long, 'receipt')).toHaveLength(1);
		expect(performance.now() - started).toBeLessThan(1000);
	});
});
