import { createTransport } from 'nodemailer';
import { log } from '$lib/server/logging';
import type { MailOutcome, MailPurpose } from '$lib/server/logging/events';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { composeMail, type MailContent } from './compose';
import type { MailServer } from './server';

/**
 * THE ONE PATH OUT for mail (#1735). The server is the operator's (`readMailServer`), the encryption
 * is required and its certificate checked, and a failure says only which of a few kinds it is: what
 * the server wrote can quote an address or a password, so of its answer only the number is kept.
 *
 * Nothing is tried again here: after a cut the message may have been taken, and a second one is
 * worse than none.
 */

const STEP_TIMEOUT_MS = 10_000;
/** For the whole exchange: a server that answers a byte at a time never times out on one step. */
const DEADLINE_MS = 25_000;

export interface MailMessage extends MailContent {
	/** One address, as a member confirmed it. */
	to: string;
}

export interface MailResult {
	outcome: MailOutcome;
	/** The three figures the server refused with, which its own documentation explains. */
	reply?: number;
	/** With `no_answer`: the whole message had left, so it may be in the mailbox. */
	mayHaveArrived?: true;
}

export async function sendMail(
	server: MailServer,
	message: MailMessage,
	purpose: MailPurpose,
	{
		deadlineMs = DEADLINE_MS,
		stepMs = STEP_TIMEOUT_MS
	}: { deadlineMs?: number; stepMs?: number } = {}
): Promise<MailResult> {
	const result = await send(server, message, stepMs, AbortSignal.timeout(deadlineMs));
	log({
		event: E.mailSend,
		attributes: {
			[A.mailPurpose]: purpose,
			[A.mailOutcome]: result.outcome,
			...(result.reply !== undefined && { [A.mailReply]: result.reply })
		}
	});
	return result;
}

async function send(
	{ host, port, encryption, auth, from }: MailServer,
	{ to, ...content }: MailMessage,
	stepMs: number,
	signal: AbortSignal
): Promise<MailResult> {
	// The library's log is the one place that says when the last byte of the message left. Nothing of
	// it is written anywhere.
	let handedOver = false;
	const ignored = () => {};
	const watch = (entry: { tnx?: string }) => {
		if (entry.tnx === 'message') handedOver = true;
	};
	const transport = createTransport({
		logger: {
			level: ignored,
			trace: ignored,
			debug: ignored,
			info: watch,
			warn: ignored,
			error: ignored,
			fatal: ignored
		},
		host,
		port,
		secure: encryption === 'tls',
		requireTLS: encryption === 'starttls',
		ignoreTLS: encryption === 'off',
		// Signs in even where the server does not offer to: a password never tried must not read as right.
		...(auth && { auth, forceAuth: true }),
		// Said outright, so NODE_TLS_REJECT_UNAUTHORIZED=0, set for something else, does not reach it.
		tls: { rejectUnauthorized: true },
		dnsTimeout: stepMs,
		connectionTimeout: stepMs,
		greetingTimeout: stepMs,
		// Longer, so a server that never says a first word is told from one that stops answering.
		socketTimeout: 2 * stepMs,
		// A message is made here whole (`composeMail`): the library never has a file or an address to open.
		disableFileAccess: true,
		disableUrlAccess: true
	});
	try {
		await transport.sendMail({
			// As objects: a string is read as a list, and `a,b@example.com` is one valid address.
			from: { name: 'BudgetPilot', address: from },
			to: { name: '', address: to },
			envelope: { from: { name: '', address: from }, to: [{ name: '', address: to }] },
			...composeMail(content),
			headers: { 'Auto-Submitted': 'auto-generated' },
			signal
		});
		return { outcome: 'sent' };
	} catch (caught) {
		const failure: MailResult = signal.aborted
			? { outcome: 'no_answer' }
			: readFailure(caught as SmtpFailure);
		return failure.outcome === 'no_answer' && handedOver
			? { ...failure, mayHaveArrived: true }
			: failure;
	} finally {
		transport.close();
	}
}

type SmtpFailure = Error & {
	code?: string;
	/** What Node called it, before the library put its own code over it. */
	originalCode?: string;
	timeoutType?: string;
	syscall?: string;
	/** One per address, when the host has several and none answers. */
	errors?: { syscall?: string }[];
	command?: string;
	responseCode?: number;
};

function readFailure(failure: SmtpFailure): MailResult {
	const { code, originalCode = '', timeoutType, command, responseCode = 0 } = failure;
	const syscall = failure.syscall ?? failure.errors?.[0]?.syscall;
	// The library reads any run of digits, which could be anything the server chose to write.
	const reply = responseCode >= 400 && responseCode <= 599 ? responseCode : undefined;
	const as = (outcome: MailOutcome): MailResult =>
		reply === undefined ? { outcome } : { outcome, reply };

	if (code === 'EDNS' || syscall === 'connect' || timeoutType === 'CONNECT_TIMEOUT') {
		return as('unreachable');
	}
	// Connected, and never a word: each side is waiting for the other to start, as port 465 does.
	if (timeoutType === 'GREETING_TIMEOUT' || timeoutType === 'UPGRADE_TIMEOUT') {
		return as('encryption');
	}
	if (code === 'ETLS' || /^(ERR_SSL_|EPROTO$)/.test(originalCode)) return as('encryption');
	// What is left of the handshake is the certificate; a cut line has a system code, as ECONNRESET.
	if (code === 'ESOCKET' && originalCode && !/^E[A-Z]+$/.test(originalCode)) {
		return as('certificate');
	}
	// « Try again later » (4xx) says nothing of the account or of an address.
	const forGood = responseCode < 400 || responseCode >= 500;
	if (forGood) {
		// 530: a server that wants a sign-in, where none is set, says so at the sender (RFC 4954).
		if (code === 'EAUTH' || responseCode === 530) return as('login');
		if (command === 'MAIL FROM') return as('sender');
		// `API`: an address the library itself refuses. The sender was checked at start.
		if (command === 'RCPT TO' || (code === 'EENVELOPE' && command === 'API')) {
			return as('recipient');
		}
	}
	// No reply and no better reason: the line was cut, maybe once the message was taken.
	return as(reply === undefined ? 'no_answer' : 'refused');
}
