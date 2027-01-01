import { prisma } from '$lib/server/db';
import { isLocalLlmEnabled, remoteModelHost } from '$lib/server/insights/modelHostConfig';
import { cancelAssistant } from './answer';

/**
 * WHETHER THIS MEMBER'S QUESTIONS MAY REACH THE MODEL (#1995, A3). The operator turns the connection on;
 * the member may turn the assistant off, and must agree before their data goes to a host that is not on
 * this machine. What they agreed to is that host by name, so a host the operator changes asks again.
 *
 * `User.assistantChoice` is written and read here alone.
 */
export type AssistantAccess =
	{ state: 'on' | 'off'; host: string | null } | { state: 'ask'; host: string };

const OFF = 'off';
const agreedTo = (host: string) => `host:${host}`;

function accessOf(stored: string | null, host: string | null): AssistantAccess {
	if (stored === OFF) return { state: 'off', host };
	if (host !== null && stored !== agreedTo(host)) return { state: 'ask', host };
	return { state: 'on', host };
}

/** Null when the operator has no model connection on: there is no assistant to speak of. */
export async function readAssistantAccess(
	userId: string,
	env: NodeJS.ProcessEnv = process.env
): Promise<AssistantAccess | null> {
	if (!isLocalLlmEnabled(env)) return null;
	const user = await prisma.user.findUnique({
		where: { id: userId },
		select: { assistantChoice: true }
	});
	const host = remoteModelHost(env);
	// An account deleted since the request was let in is asked nothing and sends nothing.
	return user ? accessOf(user.assistantChoice, host) : { state: 'off', host };
}

/**
 * Turns the assistant on or off for one member. `host` is the one their screen named: a claim, so an
 * agreement given for another host than the one in force is not kept, and false is returned.
 *
 * Written BEFORE the running question is stopped: a question asked in between reads either the choice
 * or the epoch `cancelAssistant` moved. Sent twice, it writes the same value.
 */
export async function chooseAssistant(
	userId: string,
	choice: { use: 'on' | 'off'; host?: string | null },
	env: NodeJS.ProcessEnv = process.env
): Promise<boolean> {
	const host = remoteModelHost(env);
	if (choice.use === 'on' && host !== null && choice.host !== host) return false;
	const assistantChoice = choice.use === 'off' ? OFF : host === null ? null : agreedTo(host);
	await prisma.user.updateMany({ where: { id: userId }, data: { assistantChoice } });
	if (choice.use === 'off') cancelAssistant(userId);
	return true;
}
