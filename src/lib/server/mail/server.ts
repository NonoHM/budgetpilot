import { isIP } from 'node:net';
import { readChoiceSetting, readIntegerSetting } from '$lib/server/env/readSetting';
import { OperatorFacingError } from '$lib/server/operatorFacingError';

/**
 * THE MAIL SERVER THE OPERATOR GAVE (#1735), or null: mail is optional, and nothing asks for it. It
 * lives in `.env` alone, never on /admin: whoever holds an administrator's session would otherwise
 * choose which machine of the network the app connects to, and where its password goes.
 */
export interface MailServer {
	host: string;
	port: number;
	/** `tls` from the first byte, `starttls` before anything is said: never « if it is offered ». */
	encryption: 'tls' | 'starttls' | 'off';
	auth: { user: string; pass: string } | null;
	/** The address alone: the name beside it is the app's. */
	from: string;
}

type Env = NodeJS.ProcessEnv;

/** RFC 8314: the port on which TLS starts at once. */
const IMPLICIT_TLS_PORT = 465;

/** `_` for a Compose service, whose name may hold one. */
const HOST = /^(?=.{1,253}$)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;
const ADDRESS =
	/^(?=.{1,64}@)[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?=.{1,253}$)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/;

/** One address and nothing else: no list, no name, no line break a header could start on. */
export const isMailAddress = (address: string): boolean => ADDRESS.test(address);

/** Throws an `OperatorFacingError` on a setting that cannot work, never quoting the password. */
export function readMailServer(env: Env = process.env): MailServer | null {
	const security = readChoiceSetting('BP_SMTP_SECURITY', env);
	const host = env.BP_SMTP_HOST?.trim();
	if (!host) return null;
	const port = readIntegerSetting('BP_SMTP_PORT', env);
	if (!HOST.test(host) && !isIP(host)) {
		throw new OperatorFacingError(
			'BP_SMTP_HOST must be the name or the address of a mail server and nothing else, such as smtp.example.com. The port goes in BP_SMTP_PORT.'
		);
	}
	const encryption =
		security === 'auto'
			? port === IMPLICIT_TLS_PORT
				? 'tls'
				: 'starttls'
			: (security as MailServer['encryption']);

	const user = env.BP_SMTP_USER?.trim() ?? '';
	const pass = env.BP_SMTP_PASSWORD ?? '';
	if (Boolean(user) !== Boolean(pass)) {
		const [set, missing] = user
			? ['BP_SMTP_USER', 'BP_SMTP_PASSWORD']
			: ['BP_SMTP_PASSWORD', 'BP_SMTP_USER'];
		throw new OperatorFacingError(
			`${set} is set without ${missing}. Set both, or neither for a mail server that asks for no password.`
		);
	}
	if (user && encryption === 'off') {
		throw new OperatorFacingError(
			'BP_SMTP_SECURITY=off would send BP_SMTP_PASSWORD over the network in the clear. Remove BP_SMTP_SECURITY, or remove BP_SMTP_USER and BP_SMTP_PASSWORD.'
		);
	}

	const written = env.BP_SMTP_FROM?.trim();
	if (!written && !isMailAddress(user)) {
		throw new OperatorFacingError(
			'BP_SMTP_FROM is required when BP_SMTP_USER is not an email address: it is the address mail is sent from.'
		);
	}
	const from = written || user;
	if (!isMailAddress(from)) {
		throw new OperatorFacingError(
			'BP_SMTP_FROM must be one email address and nothing else, such as budget@example.com.'
		);
	}
	return { host, port, encryption, auth: user ? { user, pass } : null, from };
}

/** Boot check: a mail server that cannot work stops the start rather than losing mail in silence. */
export function assertMailServerConfigured(env: Env = process.env): void {
	readMailServer(env);
}
