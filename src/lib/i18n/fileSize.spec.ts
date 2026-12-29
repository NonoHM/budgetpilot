import { expect, it } from 'vitest';
import { fileSizeText } from './fileSize';

it('leaves the tenths out of a rough size, except of a gigabyte', () => {
	const rough = [12_340_000, 1_240_000_000].map((bytes) => fileSizeText(bytes, 'en', true));
	expect(rough).toEqual(['12 MB', '1.2 GB']);
});

it.each([
	[0, '1 ko'],
	[999, '1 ko'],
	[340_400, '340 ko'],
	[1_000_000, '1 Mo'],
	[12_340_000, '12,3 Mo'],
	[1_024_000_000, '1 Go']
])('%i bytes read « %s »', (bytes, text) => {
	expect(fileSizeText(bytes, 'fr').replace(/\s/g, ' ')).toBe(text);
});
