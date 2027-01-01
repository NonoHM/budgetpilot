import * as m from '$lib/paraglide/messages';
import type { Locale } from '$lib/paraglide/runtime';
import icon from '../../../../static/brand/icon-192.png?inline';
import bell from './pictures/bell.png?inline';
import key from './pictures/key.png?inline';
import mail from './pictures/mail.png?inline';
import shield from './pictures/shield.png?inline';

/** What a mail is about, at a glance. Lucide's icons, in ink on a lime tile of their own. */
const PICTURES = { bell, key, mail, shield };

/**
 * WHAT EVERY MAIL LOOKS LIKE. A caller says what the mail has to say, and both versions of it, the
 * drawn one and the plain text one, are made here from the same words, so neither can lack what the
 * other has.
 *
 * Nothing in it is fetched: no remote picture, no font, no tracking. Opening a mail tells nobody,
 * and it looks the same where the app is on a home network the mailbox cannot reach.
 */
export interface MailContent {
	/** One line, and the title inside. The sender is already named BudgetPilot. */
	subject: string;
	locale: Locale;
	picture?: keyof typeof PICTURES;
	/** Under the title, as a sentence. */
	lines?: readonly string[];
	/** What the mail is for, set large: each one a value, under what it is the value of. */
	facts?: readonly MailFact[];
	/** The one thing to do. The address is written as given, in the button and in the plain text. */
	action?: { label: string; url: string };
	/** To type in the app. With an `action`, the other way to do the same thing. */
	code?: string;
	/** For whoever did not expect this mail. */
	aside?: string;
	/** How to receive no more of them, where there is a way. */
	footer?: string;
}

export interface MailFact {
	label?: string;
	value: string;
}

const ICON_ID = 'icon@budgetpilot.invalid';
const PICTURE_ID = 'picture@budgetpilot.invalid';
// No file name: several mail readers list a named picture as an attachment.
const attached = (cid: string, url: string) => ({
	cid,
	content: Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'),
	contentType: 'image/png',
	filename: false as const
});

export const composeMail = (content: MailContent) => ({
	subject: content.subject,
	text: plainText(content),
	html: page(content).markup,
	attachments: [
		attached(ICON_ID, icon),
		...(content.picture ? [attached(PICTURE_ID, PICTURES[content.picture])] : [])
	]
});

const orCode = ({ action, locale }: MailContent) =>
	action ? m.mail_or_code({}, { locale }) : undefined;

const said = ({ label, value }: MailFact, locale: Locale) =>
	label ? m.mail_fact({ label, value }, { locale }) : value;

function plainText(content: MailContent): string {
	const { subject, locale, lines = [], facts = [], action, code, aside, footer } = content;
	return [
		subject,
		lines.join('\n'),
		facts.map((fact) => said(fact, locale)).join('\n'),
		// Alone on its line, so nothing beside it is taken for a part of it.
		action && `${action.label}\n${action.url}`,
		code && [orCode(content), code].filter(Boolean).join('\n'),
		aside,
		// « -- » starts a signature, which a reply leaves out.
		footer && `-- \n${footer}`
	]
		.filter(Boolean)
		.join('\n\n')
		.concat('\n');
}

/** Markup already written here. Any other value put in `html` is text, and escaped. */
class Markup {
	constructor(readonly markup: string) {}
}

const ESCAPED: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;'
};
const escape = (text: string) => text.replace(/[&<>"']/g, (character) => ESCAPED[character]);

type Value = string | Markup | undefined | readonly Markup[];
const written = (value: Value): string =>
	value === undefined
		? ''
		: value instanceof Markup
			? value.markup
			: typeof value === 'string'
				? escape(value)
				: value.map(written).join('');

const html = (parts: TemplateStringsArray, ...values: Value[]) =>
	new Markup(String.raw({ raw: parts }, ...values.map(written)));

/** DESIGN.md's zinc steps and lime, in hex: a mail reader knows neither oklch nor a variable. */
const INK = '#18181b';
const QUIET = '#52525b';
const MUTED = '#71717a';
const BORDER = '#e4e4e7';
const ON_INK = '#fafafa';
const ON_INK_QUIET = '#a1a1aa';
const GROUND = '#fafafa';
const SUNKEN = '#f4f4f5';
const LIME = '#a3e635';
const ON_LIME = '#27272a';
const FONT =
	"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

/**
 * For the readers that follow the reader's theme. Gmail and Outlook do not: they keep the light mail
 * or turn its colours over themselves, and the icon carries its own ground for that.
 */
const DARK = `@media (prefers-color-scheme:dark){
.ground{background:#09090b!important}
.card{background:#18181b!important;border-color:#27272a!important}
.hero{background:#27272a!important}
.ink{color:#fafafa!important}
.muted{color:#a1a1aa!important}
.code{background:#27272a!important;color:#fafafa!important}
.rule{border-color:#27272a!important}
}`;

const sentence = (text: string) =>
	html`<p style="margin:8px 0 0;font-size:16px;line-height:24px;color:${ON_INK_QUIET}">${text}</p>`;

const factRow = ({ label, value }: MailFact, index: number) =>
	html`<tr>
		<td
			class="rule"
			style="padding:${index ? '14px' : '0'} 0 14px;${index ? `border-top:1px solid ${BORDER}` : ''}"
		>
			${label ? html`<p class="muted" style="margin:0 0 2px;font-size:14px;line-height:20px;color:${MUTED}">${label}</p>` : undefined}
			<p class="ink" style="margin:0;font-size:18px;line-height:26px;font-weight:700;color:${INK}">
				${value}
			</p>
		</td>
	</tr>`;

/** Tables and inline styles: Outlook for Windows, drawn by Word, reads little else. */
function page(content: MailContent): Markup {
	const { subject, locale, picture, lines = [], facts = [], action, code, aside, footer } = content;
	const preview = lines[0] ?? facts.map((fact) => said(fact, locale)).join(' · ');
	const hasBody = facts.length > 0 || action || code || aside;
	return html`<!doctype html>
		<html lang="${locale}">
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width" />
				<!-- iOS makes a call of a code, and an appointment of a date. -->
				<meta name="format-detection" content="telephone=no,date=no,address=no,email=no" />
				<meta name="color-scheme" content="light dark" />
				<meta name="supported-color-schemes" content="light dark" />
				<title>${subject}</title>
				<style>
					${new Markup(DARK)}
				</style>
			</head>
			<body class="ground" style="margin:0;padding:0;background:${GROUND}">
				${preview ? html`<div style="display:none;max-height:0;overflow:hidden">${preview}</div>` : undefined}
				<table
					role="presentation"
					class="ground"
					width="100%"
					cellpadding="0"
					cellspacing="0"
					bgcolor="${GROUND}"
					style="background:${GROUND};${new Markup(FONT)}"
				>
					<tr>
						<td align="center" style="padding:32px 16px">
							<!--[if mso]><table role="presentation" width="480" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
							<table
								role="presentation"
								width="100%"
								cellpadding="0"
								cellspacing="0"
								style="max-width:480px;text-align:left"
							>
								<tr>
									<td style="padding:0 0 16px">
										<table role="presentation" cellpadding="0" cellspacing="0">
											<tr>
												<td>
													<img
														src="cid:${ICON_ID}"
														width="28"
														height="28"
														alt=""
														style="display:block;border:0"
													/>
												</td>
												<td
													class="ink"
													style="padding-left:10px;font-size:16px;font-weight:700;color:${INK}"
												>
													BudgetPilot
												</td>
											</tr>
										</table>
									</td>
								</tr>
								<tr>
									<td
										class="card"
										bgcolor="#ffffff"
										style="background:#ffffff;border:1px solid ${BORDER};border-radius:20px;overflow:hidden;word-break:break-word"
									>
										<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
											<tr>
												<td
													class="hero"
													bgcolor="${INK}"
													style="padding:28px 24px;background:${INK};border-radius:${hasBody ? '19px 19px 0 0' : '19px'}"
												>
													${picture ? html`<img src="cid:${PICTURE_ID}" width="48" height="48" alt="" style="display:block;border:0;margin:0 0 20px" />` : undefined}
													<h1
														style="margin:0;font-size:28px;line-height:34px;font-weight:700;letter-spacing:-0.02em;color:${ON_INK}"
													>
														${subject}
													</h1>
													${lines.map(sentence)}
												</td>
											</tr>
											${
												hasBody
													? html`<tr>
															<td style="padding:24px">${body(content)}</td>
														</tr>`
													: undefined
											}
										</table>
									</td>
								</tr>
								${
									footer
										? html`<tr>
												<td
													class="muted"
													style="padding:16px 0 0;font-size:12px;line-height:18px;color:${MUTED}"
												>
													${footer}
												</td>
											</tr>`
										: undefined
								}
							</table>
							<!--[if mso]></td></tr></table><![endif]-->
						</td>
					</tr>
				</table>
			</body>
		</html> `;
}

/** Under the title: what it says, then the one thing to do. */
function body(content: MailContent): Markup {
	const { facts = [], action, code, aside } = content;
	const or = orCode(content);
	// Under the facts and nothing else, the line goes on with their hairlines.
	const alone = facts.length > 0 && !action && !code;
	return html`${
		facts.length
			? html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
					${facts.map(factRow)}
				</table>`
			: undefined
	}
	${action ? button(action, facts.length > 0) : undefined}
	${code && or ? html`<p class="muted" style="margin:24px 0 8px;font-size:14px;line-height:20px;color:${MUTED}">${or}</p>` : undefined}
	${code ? html`<p class="code" style="margin:0;padding:20px 10px 20px 16px;background:${SUNKEN};border-radius:12px;text-align:center;font-size:36px;line-height:42px;font-weight:700;letter-spacing:6px;color:${INK}">${code}</p>` : undefined}
	${aside ? html`<p class="rule muted" style="margin:0;padding:${alone ? '14px' : '20px'} 0 0;${alone ? `border-top:1px solid ${BORDER};` : ''}font-size:14px;line-height:20px;color:${QUIET}">${aside}</p>` : undefined}`;
}

/** The cell carries the padding for Word, which ignores it on a link. */
const button = ({ label, url }: { label: string; url: string }, spaced: boolean) =>
	html` <table
		role="presentation"
		width="100%"
		cellpadding="0"
		cellspacing="0"
		style="margin:${spaced ? '10px' : '0'} 0 0"
	>
		<tr>
			<td
				align="center"
				bgcolor="${LIME}"
				style="background:${LIME};border-radius:12px;mso-padding-alt:14px 24px"
			>
				<a
					href="${url}"
					target="_blank"
					style="display:block;padding:14px 24px;font-size:16px;line-height:20px;font-weight:600;color:${ON_LIME};text-decoration:none"
					>${label}</a
				>
			</td>
		</tr>
	</table>`;
