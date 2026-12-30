import { describe, expect, it } from 'vitest';
import { assertMailServerConfigured, readMailServer } from './server';

const SET = {
	BP_SMTP_HOST: 'smtp.example.test',
	BP_SMTP_USER: 'app@example.test',
	BP_SMTP_PASSWORD: 'letter-box'
};

describe('the mail server of .env (#1735)', () => {
	it('is off when no host is set, even with an account', () => {
		expect(readMailServer({})).toBeNull();
		expect(readMailServer({ ...SET, BP_SMTP_HOST: ' ' })).toBeNull();
	});

	it('asks for a host, a user and a password, and works the rest out', () => {
		expect(readMailServer(SET)).toEqual({
			host: 'smtp.example.test',
			port: 587,
			encryption: 'starttls',
			auth: { user: 'app@example.test', pass: 'letter-box' },
			from: 'app@example.test'
		});
	});

	it.each([
		[{}, 'starttls'],
		[{ BP_SMTP_PORT: '465' }, 'tls'],
		[{ BP_SMTP_PORT: '25' }, 'starttls'],
		[{ BP_SMTP_PORT: '2465', BP_SMTP_SECURITY: 'tls' }, 'tls'],
		[{ BP_SMTP_PORT: '465', BP_SMTP_SECURITY: 'starttls' }, 'starttls']
	])('with %o, encrypts by %s', (more, encryption) => {
		expect(readMailServer({ ...SET, ...more })?.encryption).toBe(encryption);
	});

	it('takes a relay that asks for no password, given an address to send from', () => {
		const relay = { BP_SMTP_HOST: 'relay', BP_SMTP_FROM: 'budget@example.test' };
		expect(readMailServer(relay)).toMatchObject({ auth: null, from: 'budget@example.test' });
		expect(readMailServer({ ...relay, BP_SMTP_SECURITY: 'off' })?.encryption).toBe('off');
	});

	it('takes the name of a Compose service', () => {
		expect(readMailServer({ ...SET, BP_SMTP_HOST: 'mail_relay' })?.host).toBe('mail_relay');
	});

	it('takes an address as the host', () => {
		expect(readMailServer({ ...SET, BP_SMTP_HOST: '192.0.2.10' })?.host).toBe('192.0.2.10');
		expect(readMailServer({ ...SET, BP_SMTP_HOST: '2001:db8::1' })?.host).toBe('2001:db8::1');
	});

	it.each([
		['a port in the host', { BP_SMTP_HOST: 'smtp.example.test:587' }, /^BP_SMTP_HOST must be/],
		['an address of a site', { BP_SMTP_HOST: 'smtp://example.test' }, /^BP_SMTP_HOST must be/],
		['an empty label in the host', { BP_SMTP_HOST: 'smtp..example.test' }, /^BP_SMTP_HOST must be/],
		['a doubled dot', { BP_SMTP_FROM: 'budget@example..test' }, /^BP_SMTP_FROM must be/],
		['a user alone', { BP_SMTP_PASSWORD: '' }, /^BP_SMTP_USER is set without BP_SMTP_PASSWORD/],
		['a password alone', { BP_SMTP_USER: '' }, /^BP_SMTP_PASSWORD is set without BP_SMTP_USER/],
		['no sender to work out', { BP_SMTP_USER: 'apikey' }, /^BP_SMTP_FROM is required/],
		['a sender with a name', { BP_SMTP_FROM: 'Me <me@example.test>' }, /^BP_SMTP_FROM must be/],
		[
			'a sender on two lines',
			{ BP_SMTP_FROM: 'me@example.test\r\nBcc: x@y.test' },
			/^BP_SMTP_FROM must/
		],
		['a password in the clear', { BP_SMTP_SECURITY: 'off' }, /^BP_SMTP_SECURITY=off would send/],
		['an unknown encryption', { BP_SMTP_SECURITY: 'ssl' }, /^BP_SMTP_SECURITY must be one of/],
		['a port out of range', { BP_SMTP_PORT: '70000' }, /^BP_SMTP_PORT=70000 is above/]
	])('refuses %s at the start, without the password', (_, more, reason) => {
		const refused = () => assertMailServerConfigured({ ...SET, ...more });
		expect(refused).toThrow(reason);
		expect(refused).not.toThrow(/letter-box/);
	});
});
