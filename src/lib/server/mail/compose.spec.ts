import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { composeMail, type MailContent } from './compose';
import { sendMail } from './send';
import { readMail, startSmtpServer } from './smtpServer.testing';

const LINK = 'https://budget.example.test/login/mail#k-1.a_b~c';
const FULL: MailContent = {
	subject: 'Sign in',
	locale: 'en',
	picture: 'key',
	lines: ['Works once.', 'For 10 minutes.'],
	facts: [{ label: 'Device', value: 'Firefox on Linux' }, { value: 'Large expense' }],
	action: { label: 'Open BudgetPilot', url: LINK },
	code: '1234 5678',
	aside: 'Not requested? Ignore this message.',
	footer: 'To stop these emails: Settings.'
};

/** What a person reads of the drawn version: one line per element, from the first visible one on. */
const seen = (html: string) =>
	[...html.slice(html.indexOf('<table')).matchAll(/>([^<>]+)</g)]
		.map(([, text]) => text.trim())
		.filter(Boolean);

describe('the one look of every mail', () => {
	it('says the same words in both versions, in the same order', () => {
		const { text, html } = composeMail(FULL);
		expect(text).toBe(
			[
				'Sign in',
				'Works once.\nFor 10 minutes.',
				'Device: Firefox on Linux\nLarge expense',
				`Open BudgetPilot\n${LINK}`,
				'Or type this code:\n1234 5678',
				'Not requested? Ignore this message.',
				'-- \nTo stop these emails: Settings.\n'
			].join('\n\n')
		);
		expect(seen(html)).toEqual([
			'BudgetPilot',
			...text
				.split('\n')
				.filter((line) => line && line !== '-- ' && line !== LINK)
				// The label stands above its value.
				.flatMap((line) => line.split(/(?<=^Device): /))
		]);
		// Before it, only the line a list of mails shows beside the subject.
		expect(html).toMatch(
			/<body[^>]*>\s*<div style="display:none[^>]*>Works once\.<\/div>\s*<table/
		);
		expect(html.match(/<a\s[^>]*>/g)).toEqual([expect.stringContaining(`href="${LINK}"`)]);
	});

	it('leaves out what a mail does not have', () => {
		const { text, html } = composeMail({ subject: '2 new alerts', locale: 'en' });
		expect(text).toBe('2 new alerts\n');
		expect(seen(html)).toEqual(['BudgetPilot', '2 new alerts']);
		expect(html).not.toMatch(/undefined|<a\s|border-top|display:none|picture@/);
	});

	it('offers a code as the other way only beside a button', () => {
		const { text, html } = composeMail({ ...FULL, action: undefined });
		expect(text).toContain('\n\n1234 5678\n\n');
		expect(text + html).not.toContain('Or type this code');
	});

	it('shows markup in a name as the text it is', () => {
		const hostile = `"><img src=x onerror='a()'>&amp;`;
		const { html } = composeMail({
			subject: hostile,
			locale: 'en',
			lines: [hostile],
			facts: [{ label: hostile, value: hostile }],
			action: { label: hostile, url: `https://budget.example.test/"><script>` },
			code: hostile,
			aside: hostile,
			footer: hostile
		});
		const shown = '&quot;&gt;&lt;img src=x onerror=&#39;a()&#39;&gt;&amp;amp;';
		// Title, preview, heading, line, fact and its label, button, code, aside and footer.
		expect(html.split(shown)).toHaveLength(11);
		expect(html.match(/<img/g)).toHaveLength(1);
		expect(html).not.toContain('<script');
	});

	it('fetches nothing when it is opened', () => {
		const { html, attachments } = composeMail({ ...FULL, action: undefined });
		const ids = [...html.matchAll(/\bsrc="cid:([^"]+)"/g)].map(([, id]) => id);
		expect(attachments.map(({ cid }) => cid)).toEqual(ids);
		expect(attachments[0].content).toEqual(readFileSync('static/brand/icon-192.png'));
		expect(attachments[1].content).toEqual(readFileSync('src/lib/server/mail/pictures/key.png'));
		expect(html.match(/\bsrc=/g)).toHaveLength(2);
		expect(html).not.toMatch(/https?:|url\(|@import|<link/);
	});

	it('shows the first fact beside the subject in a list of mails, when it has no sentence', () => {
		const { html } = composeMail({ ...FULL, lines: undefined });
		expect(html).toMatch(/<div style="display:none[^>]*>Device: Firefox on Linux · Large expense</);
	});

	it('is written in the language of the member', () => {
		const { text, html } = composeMail({ ...FULL, locale: 'fr' });
		expect(html).toContain('<html lang="fr">');
		expect(text).toContain('Ou saisir ce code :\n1234 5678');
	});

	it('arrives whole: both versions, and the icon as a part of the drawn one', async () => {
		const smtp = await startSmtpServer({ key: '', cert: '' }, { offersStartTls: false });
		try {
			const server = { host: '127.0.0.1', port: smtp.port, from: 'budget@example.test' };
			const content = { ...FULL, subject: 'Connexion à l’été', lines: ['Été.'] };
			await sendMail(
				{ ...server, encryption: 'off', auth: null },
				{ to: 'paul.mercier@example.test', ...content },
				'test'
			);
			const [raw] = smtp.messages;
			const { text, html } = composeMail(content);
			expect(readMail(raw)).toEqual({
				to: 'paul.mercier@example.test',
				subject: content.subject,
				text: text.trimEnd(),
				html: html.trimEnd()
			});
			expect(raw).toMatch(/multipart\/alternative[^]*text\/plain[^]*multipart\/related/);
			expect(raw).toMatch(/Content-Type: image\/png\r\n/);
			// A name, or « attachment », is what makes a reader list it under the mail.
			expect(raw).not.toMatch(/;\s*(file)?name=|Disposition: attachment/);
		} finally {
			await smtp.close();
		}
	});
});
