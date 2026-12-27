import { describe, expect, it } from 'vitest';
import { crc32 } from 'node:zlib';
import { isWellFormedAccessToken, mintAccessToken } from './accessTokenFormat';

const BODY = 43;

describe('the access token format (#1523)', () => {
	it('is the prefix, 256 random bits and a checksum, all base62', () => {
		const tokens = Array.from({ length: 200 }, mintAccessToken);
		expect({
			shaped: tokens.every((token) => /^bp_pat_[0-9A-Za-z]{49}$/.test(token)),
			wellFormed: tokens.every(isWellFormedAccessToken),
			distinct: new Set(tokens).size
		}).toStrictEqual({ shaped: true, wellFormed: true, distinct: 200 });
	});

	// The checksum is what lets a secret scanner tell a real token from a look-alike, so it is
	// recomputed here with nothing of the module's own.
	it('ends with the CRC32 of the random part', () => {
		const token = mintAccessToken();
		const body = token.slice('bp_pat_'.length, 'bp_pat_'.length + BODY);
		const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
		const checksum = [...token.slice(-6)].reduce((sum, c) => sum * 62 + digits.indexOf(c), 0);
		expect(checksum).toBe(crc32(body));
	});

	it('refuses a typo, a truncation, another prefix and anything around it', () => {
		const token = mintAccessToken();
		const swapped = token.at(12) === 'a' ? 'b' : 'a';
		const broken = [
			token.slice(0, 12) + swapped + token.slice(13),
			token.slice(0, -1),
			`${token}a`,
			` ${token}`,
			`${token}\n`,
			token.replace('bp_pat_', 'xx_pat_'),
			'bp_pat_',
			''
		];
		expect(broken.filter(isWellFormedAccessToken)).toStrictEqual([]);
	});
});
