import { prisma } from '$lib/server/db';
import { errorFields, log } from '$lib/server/logging';
import { logPasswordResetOnServer, logTwoFactorResetOnServer } from '$lib/server/logging/authn';
import { EVENT as E } from '$lib/server/logging/names';
import { sendSecurityNoticeTo, type SecurityNoticeKind } from './securityNotice';

/**
 * Puts the resets made with `scripts/reset-password.mjs` (#1792) and `scripts/reset-two-factor.mjs`
 * (#155) in the server's log. Such a command is a process of its own: what it prints is not in the container's log, and a line written there around
 * the server would break the sealed chain. So it stores its event with a count of 0, and the server
 * writes the line and sets the count to 1.
 */

const EVERY_MS = 60 * 1000;
const LOGGERS = {
	password_reset_on_server: logPasswordResetOnServer,
	two_factor_reset_on_server: logTwoFactorResetOnServer
} satisfies Partial<Record<SecurityNoticeKind, (userId: string, at: Date) => void>>;
type ServerReset = keyof typeof LOGGERS;
const UNLOGGED = { kind: { in: Object.keys(LOGGERS) }, count: 0 };

let timer: ReturnType<typeof setInterval> | undefined;
let failing = false;

/** At start, then every minute. A pass that fails never holds the start: the next minute retries. */
export async function startServerResetLog(): Promise<void> {
	await look();
	timer ??= setInterval(() => void look(), EVERY_MS);
	timer.unref();
}

// Said once until a pass works again. Silence would read as « no reset was made ».
async function look(): Promise<void> {
	try {
		await logServerResets();
		failing = false;
	} catch (caught) {
		if (!failing) log({ event: E.authnResetLogFailed, attributes: errorFields(caught) });
		failing = true;
	}
}

export async function logServerResets(): Promise<void> {
	const resets = await prisma.securityEvent.findMany({
		where: UNLOGGED,
		orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
		select: { id: true, userId: true, kind: true, occurredAt: true }
	});
	for (const { id, userId, kind: stored, occurredAt } of resets) {
		const kind = stored as ServerReset;
		// The line is written last, while the row is held, so two processes write one, and a stop in between
		// writes it again rather than never.
		const logged = await prisma.$transaction(async (tx) => {
			const { count } = await tx.securityEvent.updateMany({
				where: { id, ...UNLOGGED },
				data: { count: 1 }
			});
			if (count === 1) LOGGERS[kind](userId, occurredAt);
			return count === 1;
		});
		// The member is told from here too, since the command has no mail server of its own (#2031).
		if (logged) sendSecurityNoticeTo(userId, kind, { at: occurredAt });
	}
}
