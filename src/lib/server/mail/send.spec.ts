import dns from 'node:dns';
import { setDefaultCACertificates, getCACertificates } from 'node:tls';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { log } from '$lib/server/logging';
import { sendMail } from './send';
import type { MailServer } from './server';
import {
	makeCertificate,
	startSmtpServer,
	type SmtpScript,
	type SmtpServer
} from './smtpServer.testing';

vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<object>()),
	log: vi.fn()
}));

const trusted = makeCertificate();
const unknown = makeCertificate();
const system = getCACertificates('default');
beforeAll(() => setDefaultCACertificates([...system, trusted.cert]));
afterAll(() => setDefaultCACertificates(system));

let running: SmtpServer | undefined;
afterEach(async () => {
	await running?.close();
	running = undefined;
	vi.mocked(log).mockClear();
});

const PASSWORD = 'letter-box';
const message = {
	to: 'paul.mercier@example.test',
	subject: 'Été',
	locale: 'fr',
	lines: ['Ça marche.']
} as const;

async function send(
	script: SmtpScript = {},
	server: Partial<MailServer> = {},
	{
		certificate = trusted,
		...options
	}: { certificate?: typeof trusted; deadlineMs?: number; stepMs?: number } = {}
) {
	running = await startSmtpServer(certificate, script);
	const result = await sendMail(
		{
			host: 'localhost',
			port: running.port,
			encryption: script.implicit ? 'tls' : 'starttls',
			auth: { user: 'app@example.test', pass: PASSWORD },
			from: 'app@example.test',
			...server
		},
		message,
		'test',
		options
	);
	return { result, server: running };
}

const secrets = [PASSWORD, `\0app@example.test\0${PASSWORD}`].flatMap((secret) => [
	secret,
	Buffer.from(secret).toString('base64')
]);

describe('sending a mail (#1735)', () => {
	it.each([{}, { implicit: true }])(
		'hands it over with %o, all of it encrypted',
		async (script) => {
			const { result, server } = await send(script);
			expect(result).toEqual({ outcome: 'sent' });
			const clear = server.commands.filter(({ encrypted }) => !encrypted).map(({ line }) => line);
			expect(clear.map((line) => line.split(' ')[0])).toEqual(
				script.implicit ? [] : ['EHLO', 'STARTTLS']
			);
			expect(server.commands.map(({ line }) => line)).toEqual(
				expect.arrayContaining([
					'MAIL FROM:<app@example.test>',
					'RCPT TO:<paul.mercier@example.test>'
				])
			);
			const [mail] = server.messages;
			expect(mail).toMatch(/^From: BudgetPilot <app@example\.test>\r?$/m);
			expect(mail).toMatch(/^To: paul\.mercier@example\.test\r?$/m);
			// RFC 3834: an answering machine leaves a mail that says so alone.
			expect(mail).toMatch(/^Auto-Submitted: auto-generated\r?$/m);
			expect(mail).not.toMatch(/nodemailer/i);
		}
	);

	it('sends nothing, and no password, where the encryption is taken away', async () => {
		const { result, server } = await send({
			offersStartTls: false,
			answers: { STARTTLS: '502 no' }
		});
		expect(result).toEqual({ outcome: 'encryption', reply: 502 });
		expect(server.commands.map(({ line }) => line.split(' ')[0])).not.toContain('AUTH');
		expect(server.messages).toEqual([]);
	});

	it.each([{}, { implicit: true }])(
		'sends nothing to a server whose certificate is not trusted, with %o',
		async (script) => {
			const { result, server } = await send(script, {}, { certificate: unknown });
			expect(result).toEqual({ outcome: 'certificate' });
			expect(server.messages).toEqual([]);
			expect(server.commands.some(({ line }) => line.startsWith('AUTH'))).toBe(false);
		}
	);

	it('checks the certificate even where Node was told not to', async () => {
		vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
		try {
			const { result } = await send({}, {}, { certificate: unknown });
			expect(result).toEqual({ outcome: 'certificate' });
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('signs in even where the server does not offer to, so a password is never left untried', async () => {
		const { result } = await send({ offersAuth: false, answers: { AUTH: '503 no sign-in here' } });
		expect(result).toEqual({ outcome: 'login', reply: 503 });
	});

	it('says the message may have left when the server hangs up on it', async () => {
		const { result } = await send({ hangsUpAt: 'END' });
		expect(result).toEqual({ outcome: 'no_answer', mayHaveArrived: true });
	});

	it.each(['EHLO', 'AUTH', 'MAIL', 'RCPT', 'DATA'])(
		'says the message did not leave when the server hangs up at %s',
		async (command) => {
			const { result } = await send({ hangsUpAt: command });
			expect(result.mayHaveArrived).toBeUndefined();
		}
	);

	it('says the message may have left when its last answer never comes', async () => {
		const { result } = await send({ answers: { END: '' } }, {}, { deadlineMs: 700 });
		expect(result).toEqual({ outcome: 'no_answer', mayHaveArrived: true });
	});

	it('keeps no number that is not an SMTP reply', async () => {
		const { result } = await send({ answers: { AUTH: '5354242424242424 no' } });
		expect(result.reply).toBeUndefined();
	});

	it('refuses a trusted certificate that is for another name', async () => {
		const { result } = await send({}, { host: '127.0.0.1' });
		expect(result).toEqual({ outcome: 'certificate' });
	});

	it('uses no encryption only when told so, and then never tries it', async () => {
		const { result, server } = await send({}, { encryption: 'off', auth: null });
		expect(result).toEqual({ outcome: 'sent' });
		expect(server.commands.map(({ line }) => line.split(' ')[0])).not.toContain('STARTTLS');
	});

	it.each([
		['AUTH', '454 later', { outcome: 'refused', reply: 454 }],
		['MAIL', '451 later', { outcome: 'refused', reply: 451 }],
		['RCPT', '450 greylisted', { outcome: 'refused', reply: 450 }],
		['AUTH', '535 5.7.8 no', { outcome: 'login', reply: 535 }],
		['MAIL', '530 sign in first', { outcome: 'login', reply: 530 }],
		['MAIL', '550 not yours', { outcome: 'sender', reply: 550 }],
		['RCPT', '550 nobody', { outcome: 'recipient', reply: 550 }],
		['END', '554 spam', { outcome: 'refused', reply: 554 }],
		['GREETING', '554 go away', { outcome: 'refused', reply: 554 }]
	])('says what a refusal at %s was about', async (command, answer, expected) => {
		const { result } = await send({ answers: { [command]: answer } });
		expect(result).toEqual(expected);
	});

	it('says the two sides do not speak the same encryption', async () => {
		const { result } = await send({}, { encryption: 'tls' });
		expect(result).toEqual({ outcome: 'encryption' });
	});

	it('says nobody is there', async () => {
		const { server } = await send();
		await server.close();
		const at = (host: string) =>
			sendMail(
				{ host, port: server.port, encryption: 'starttls', auth: null, from: 'a@example.test' },
				message,
				'test'
			);
		expect(await at('localhost')).toEqual({ outcome: 'unreachable' });
		expect(await at('nowhere.invalid')).toEqual({ outcome: 'unreachable' });
		// A host with several addresses, as most have: Node then reports one failure for all of them.
		const lookup = vi.spyOn(dns, 'lookup').mockImplementation(((
			_host: string,
			_options: unknown,
			done: (error: null, found: { address: string; family: number }[]) => void
		) =>
			done(null, [
				{ address: '127.0.0.1', family: 4 },
				{ address: '127.0.0.2', family: 4 }
			])) as never);
		const several = await at('several.invalid');
		expect(lookup).toHaveBeenCalled();
		lookup.mockRestore();
		expect(several).toEqual({ outcome: 'unreachable' });
	});

	it.each<SmtpScript>([{ answers: { GREETING: '' } }, { answers: { RCPT: '' } }, { drips: true }])(
		'gives up at the deadline on a server with %o, and lets go of it',
		async (script) => {
			const started = Date.now();
			const { result, server } = await send(script, {}, { deadlineMs: 700 });
			expect(result).toEqual({ outcome: 'no_answer' });
			expect(Date.now() - started).toBeLessThan(5_000);
			await vi.waitFor(() => expect(server.open()).toBe(0));
		}
	);

	// What a port that expects TLS at once does with STARTTLS, too: it waits for the other side.
	it('tells a server that never speaks from one that goes quiet once it has the message', async () => {
		const silent = await send({ answers: { GREETING: '' } }, {}, { stepMs: 300 });
		expect(silent.result).toEqual({ outcome: 'encryption' });
		await running?.close();
		const quiet = await send({ answers: { END: '' } }, {}, { stepMs: 300 });
		expect(quiet.result).toEqual({ outcome: 'no_answer', mayHaveArrived: true });
	});

	// Both are addresses an account may be registered with, and both read as a list to a mail parser.
	it.each([
		'x<victim@corp.example.test>',
		'x<victim@corp.example.test',
		'victim,me@corp.example.test'
	])('never writes to somebody else for an account whose address is %s', async (to) => {
		running = await startSmtpServer(trusted);
		const result = await sendMail(
			{
				host: 'localhost',
				port: running.port,
				encryption: 'starttls',
				auth: null,
				from: 'a@b.test'
			},
			{ to, subject: 'x', locale: 'en' },
			'test'
		);
		const recipients = running.commands
			.map(({ line }) => line)
			.filter((line) => line.startsWith('RCPT'));
		if (result.outcome === 'sent') expect(recipients).toEqual([`RCPT TO:<${to}>`]);
		else expect([result.outcome, recipients]).toEqual(['recipient', []]);
	});

	it.each([
		['a@example.test>\r\nRCPT TO:<b@example.test', 'x', 'x', []],
		['a@example.test', 'x\r\nBcc: b@example.test', 'one\r\n.\r\nQUIT', ['RCPT TO:<a@example.test>']]
	])(
		'gives %j, %j and %j no way to add a command, a header or a recipient',
		async (to, subject, text, expected) => {
			running = await startSmtpServer(trusted);
			const { outcome } = await sendMail(
				{
					host: 'localhost',
					port: running.port,
					encryption: 'starttls',
					auth: null,
					from: 'a@b.test'
				},
				{ to, subject, locale: 'en', lines: [text] },
				'test'
			);
			const lines = running.commands.map(({ line }) => line);
			expect(lines.filter((line) => line.startsWith('RCPT'))).toEqual(expected);
			expect(outcome).toBe(expected.length ? 'sent' : 'recipient');
			expect(running.messages).toHaveLength(expected.length);
			// A body may say « Bcc: »; the lines above the first empty one may not.
			expect(running.messages.map((raw) => raw.split('\r\n\r\n', 1)[0]).join()).not.toMatch(
				/^Bcc:/m
			);
			// The dot is doubled, and what follows it is still text.
			if (expected.length) expect(running.messages[0]).toMatch(/^\.\.\r\nQUIT/m);
		}
	);

	it('gives a whole exchange under half a minute', async () => {
		const deadline = vi.spyOn(AbortSignal, 'timeout');
		await send();
		expect(deadline).toHaveBeenCalledExactlyOnceWith(25_000);
		deadline.mockRestore();
	});

	it('writes one line, with how it ended and nothing of the mail or the server', async () => {
		const printed = (['log', 'info', 'debug', 'warn', 'error'] as const).map((level) =>
			vi.spyOn(console, level).mockImplementation(() => {})
		);
		await send({ answers: { AUTH: '535 app@example.test letter-box refused' } });
		expect(vi.mocked(log).mock.calls).toEqual([
			[
				{
					event: 'budgetpilot.mail.send',
					attributes: {
						'budgetpilot.mail.purpose': 'test',
						'budgetpilot.mail.outcome': 'login',
						'budgetpilot.mail.reply': 535
					}
				}
			]
		]);
		for (const spy of printed) {
			expect(spy).not.toHaveBeenCalled();
			spy.mockRestore();
		}
	});

	it('answers with no trace of the password, whatever the server says', async () => {
		const { result } = await send({ answers: { AUTH: `535 ${secrets.join(' ')}` } });
		for (const secret of secrets) expect(JSON.stringify(result)).not.toContain(secret);
	});
});
