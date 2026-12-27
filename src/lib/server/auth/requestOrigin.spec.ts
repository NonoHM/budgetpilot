import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { requestOrigin } from './requestOrigin';

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0';

function origin(peer: string, headers: Record<string, string> = {}) {
	return requestOrigin({
		getClientAddress: () => peer,
		request: new Request('http://app.example.test/login', { headers })
	});
}

describe('requestOrigin', () => {
	let configured: string | undefined;
	beforeEach(() => {
		configured = process.env.TRUSTED_PROXIES;
		delete process.env.TRUSTED_PROXIES;
	});
	afterEach(() => {
		if (configured === undefined) delete process.env.TRUSTED_PROXIES;
		else process.env.TRUSTED_PROXIES = configured;
	});

	it('returns the coarse device and network, and nothing else', () => {
		expect(origin('203.0.113.57', { 'user-agent': FIREFOX })).toEqual({
			browser: 'firefox',
			os: 'linux',
			network: '203.0.113.0/24'
		});
	});

	it('keeps the network of a client on the LAN that came through no proxy', () => {
		expect(origin('192.168.1.20').network).toBe('192.168.1.0/24');
	});

	it('names no network when a proxy forwarded the request and is not declared', () => {
		expect(origin('172.18.0.1', { 'x-forwarded-for': '203.0.113.57' }).network).toBeNull();
	});

	it.each(['100.64.0.9', 'fe80::1%eth0', '::ffff:172.18.0.1'])(
		'knows %s for an address only a proxy or a LAN has',
		(peer) => {
			expect(origin(peer, { 'x-forwarded-for': '203.0.113.57' }).network).toBeNull();
		}
	);

	it('counts a hop it cannot read as another address', () => {
		expect(origin('172.18.0.1', { 'x-forwarded-for': 'unknown' }).network).toBeNull();
	});

	it('names no network when only the second of two chained proxies is declared', () => {
		process.env.TRUSTED_PROXIES = '172.18.0.1';
		expect(origin('172.18.0.1', { 'x-forwarded-for': '203.0.113.57, 10.0.0.5' }).network).toBe(
			null
		);
	});

	it('names the client behind a declared proxy, on the internet or on the LAN', () => {
		process.env.TRUSTED_PROXIES = '172.18.0.1';
		expect(origin('172.18.0.1', { 'x-forwarded-for': '203.0.113.57' }).network).toBe(
			'203.0.113.0/24'
		);
		expect(origin('172.18.0.1', { 'x-forwarded-for': '192.168.1.20' }).network).toBe(
			'192.168.1.0/24'
		);
	});

	it.each([
		['192.168.1.20:5555', '192.168.1.0/24'],
		['[FD00:0:0::20]:443', 'fd00::/48']
	])('knows the LAN client written %s for the address it resolved', (hop, network) => {
		process.env.TRUSTED_PROXIES = '172.18.0.1';
		expect(origin('172.18.0.1', { 'x-forwarded-for': hop }).network).toBe(network);
	});

	// Anyone can send the header, so it hides nothing about a client reaching the app from outside.
	it('keeps the network of a public peer that sends the header itself', () => {
		expect(origin('203.0.113.57', { 'x-forwarded-for': '198.51.100.9' }).network).toBe(
			'203.0.113.0/24'
		);
	});
});
