import * as m from '$lib/paraglide/messages';
import type { Locale } from '$lib/paraglide/runtime';
import icon from '../../../../static/brand/icon-192.png?inline';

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
	lines?: readonly string[];
	/** The one thing to do. The address is written as given, in the button and in the plain text. */
	action?: { label: string; url: string };
	/** To type in the app. With an `action`, the other way to do the same thing. */
	code?: string;
	/** For whoever did not expect this mail. */
	aside?: string;
	/** How to receive no more of them, where there is a way. */
	footer?: string;
}

const ICON_ID = 'icon@budgetpilot.invalid';
const ICON = Buffer.from(icon.slice(icon.indexOf(',') + 1), 'base64');

export const composeMail = (content: MailContent) => ({
	subject: content.subject,
	text: plainText(content),
	html: page(content).markup,
	// No file name: several mail readers list a named picture as an attachment.
	attachments: [{ cid: ICON_ID, content: ICON, contentType: 'image/png', filename: false as const }]
});

const orCode = ({ action, locale }: MailContent) =>
	action ? m.mail_or_code({}, { locale }) : undefined;

function plainText(content: MailContent): string {
	const { subject, lines = [], action, code, aside, footer } = content;
	return [
		subject,
		lines.join('\n'),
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
.ink{color:#fafafa!important}
.muted{color:#a1a1aa!important}
.code{background:#27272a!important;color:#fafafa!important}
.rule{border-color:#27272a!important}
}`;

const paragraph = (text: string) =>
	html`<p class="ink" style="margin:0 0 8px;font-size:16px;line-height:24px;color:${INK}">
		${text}
	</p>`;

/** Tables and inline styles: Outlook for Windows, drawn by Word, reads little else. */
function page(content: MailContent): Markup {
	const { subject, locale, lines = [], action, code, aside, footer } = content;
	const or = orCode(content);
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
				${lines[0] ? html`<div style="display:none;max-height:0;overflow:hidden">${lines[0]}</div>` : undefined}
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
										style="padding:32px 24px;background:#ffffff;border:1px solid ${BORDER};border-radius:16px;word-break:break-word"
									>
										<h1
											class="ink"
											style="margin:0 0 12px;font-size:24px;line-height:30px;font-weight:700;color:${INK}"
										>
											${subject}
										</h1>
										${lines.map(paragraph)} ${action ? button(action) : undefined}
										${code && or ? html`<p class="muted" style="margin:24px 0 0;font-size:14px;line-height:20px;color:${MUTED}">${or}</p>` : undefined}
										${code ? html`<p class="code" style="margin:${or ? '8px' : '16px'} 0 0;padding:16px;background:${SUNKEN};border-radius:12px;text-align:center;font-size:30px;line-height:36px;font-weight:700;letter-spacing:4px;color:${INK}">${code}</p>` : undefined}
										${aside ? html`<p class="rule muted" style="margin:24px 0 0;padding:16px 0 0;border-top:1px solid ${BORDER};font-size:14px;line-height:20px;color:${QUIET}">${aside}</p>` : undefined}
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

/** The cell carries the padding for Word, which ignores it on a link. */
const button = ({ label, url }: { label: string; url: string }) =>
	html` <table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0 0">
		<tr>
			<td bgcolor="${LIME}" style="background:${LIME};border-radius:12px;mso-padding-alt:12px 24px">
				<a
					href="${url}"
					target="_blank"
					style="display:inline-block;padding:12px 24px;font-size:16px;line-height:20px;font-weight:600;color:${ON_LIME};text-decoration:none"
					>${label}</a
				>
			</td>
		</tr>
	</table>`;
