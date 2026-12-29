import { prisma } from '$lib/server/db';
import { errorFields, log } from '$lib/server/logging';
import { logPasswordResetOnServer } from '$lib/server/logging/authn';
import { EVENT as E } from '$lib/server/logging/names';

/**
 * Puts the resets made with `scripts/reset-password.mjs` in the server's log (#1792). The command is
 * a process of its own: what it prints is not in the container's log, and a line written there around
 * the server would break the sealed chain. So it stores its event with a count of 0, and the server
 * writes the line and sets the count to 1.
 */

const EVERY_MS = 60 * 1000;
const UNLOGGED = { kind: 'password_reset_on_server', count: 0 };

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
		if (!failing) log({ event: E.authnPasswordResetLogFailed, attributes: errorFields(caught) });
		failing = true;
	}
}

export async function logServerResets(): Promise<void> {
	const resets = await prisma.securityEvent.findMany({
		where: UNLOGGED,
		orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
		select: { id: true, userId: true, occurredAt: true }
	});
	for (const { id, userId, occurredAt } of resets) {
		// The line is written last, while the row is held, so two processes write one, and a stop in between
		// writes it again rather than never.
		await prisma.$transaction(async (tx) => {
			const { count } = await tx.securityEvent.updateMany({
				where: { id, ...UNLOGGED },
				data: { count: 1 }
			});
			if (count === 1) logPasswordResetOnServer(userId, occurredAt);
		});
	}
}
