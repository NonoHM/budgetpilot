import { randomBytes } from 'node:crypto';
import { crc32 } from 'node:zlib';

/**
 * How an access token is written (#1523): `bp_pat_`, 256 random bits, then a CRC32, both in base62,
 * as GitHub writes its own. The prefix lets a secret scanner find a leaked token; the checksum tells
 * a real one from a look-alike, and refuses a typo before the database is read. It proves nothing:
 * only the stored hash does.
 */
export const ACCESS_TOKEN_PREFIX = 'bp_pat_';

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** 62^43 is just over 2^256, and 62^6 is over 2^32. */
const BODY_LENGTH = 43;
const CHECKSUM_LENGTH = 6;
const SHAPE = /^bp_pat_([0-9A-Za-z]{43})([0-9A-Za-z]{6})$/;

function base62(value: bigint, length: number): string {
	let digits = '';
	for (let rest = value; rest > 0n; rest /= 62n) digits = DIGITS[Number(rest % 62n)] + digits;
	return digits.padStart(length, '0');
}

const checksum = (body: string) => base62(BigInt(crc32(body)), CHECKSUM_LENGTH);

export function mintAccessToken(): string {
	const body = base62(BigInt(`0x${randomBytes(32).toString('hex')}`), BODY_LENGTH);
	return `${ACCESS_TOKEN_PREFIX}${body}${checksum(body)}`;
}

export function isWellFormedAccessToken(value: string): boolean {
	const parts = SHAPE.exec(value);
	return parts !== null && checksum(parts[1]) === parts[2];
}
