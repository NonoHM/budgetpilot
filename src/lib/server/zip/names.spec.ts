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
		expect(archiveNames([name], 'qif')).toEqual([file]);
	});

	it('gives no two files the same name, on a disk that ignores case and accents either', () => {
		expect(archiveNames(['Joint', 'joint', 'Jôint', 'Joint (2)'], 'ofx')).toEqual([
			'Joint.ofx',
			'joint (2).ofx',
			'Jôint (3).ofx',
			'Joint (2) (2).ofx'
		]);
	});
});
