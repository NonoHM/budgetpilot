import { describe, expect, it } from 'vitest';
import { networkText } from './networkText';

/** #1642: a stored network as a member can compare it with the address their provider shows. */
describe('networkText', () => {
	it.each([
		['203.0.113.0/24', '203.0.113.x'],
		['10.0.0.0/24', '10.0.0.x'],
		['2001:db8:abc::/48', '2001:db8:abc:x'],
		['2001:db8::/48', '2001:db8:0:x'],
		['fe80::/48', 'fe80:0:0:x']
	])('%s reads %s', (network, text) => {
		expect(networkText(network)).toBe(text);
	});

	// A width a later version may store: shown as it is, never with a part silently wrong.
	it('leaves any other width as it is stored', () => {
		expect(networkText('192.0.2.0/23')).toBe('192.0.2.0/23');
	});
});
