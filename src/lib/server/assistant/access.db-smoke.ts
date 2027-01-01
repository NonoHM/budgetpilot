import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { closeFakeHosts, envFor, fakeHost, tags, version } from '../insights/fakeModelHost.fixture';
import { POST, PUT } from '../../../routes/assistant/+server';
import { readAssistantAccess } from './access';
import { cancelAssistant } from './answer';

/**
 * The member's choice (#1995, A3) on a real engine, through the real route and a model host on a real
 * socket: whose row is written, and what stops when it changes. See vitest.db.config.ts to run this.
 */

if (!process.env.DATABASE_URL) {
	throw new Error('This suite writes to a real database. Set DATABASE_URL to a throwaway one.');
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

/** As long as a host name can be. */
const REMOTE = `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.example`;
const created: string[] = [];
let member: string;
let other: string;
async function makeMember(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `assistant-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	created.push(id);
	return id;
}
const choiceOf = async (id: string) =>
	(await prisma.user.findUniqueOrThrow({ where: { id }, select: { assistantChoice: true } }))
		.assistantChoice;
function send(handler: typeof POST, id: string, sent: unknown) {
	const body = JSON.stringify(sent);
	const request = new Request('http://localhost/assistant', {
		method: 'POST',
		body,
		headers: { 'content-type': 'application/json', 'content-length': String(body.length) }
	});
	return handler(requestEvent({ locals: { user: { id } }, request }));
}
const answerOf = async (response: Response) =>
	JSON.parse((await response.text()).trim().split('\n').at(-1)!).answer;
const QUESTION = { question: 'How are my goals doing?' };
const useEnv = (env: NodeJS.ProcessEnv) => {
	for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
};
const useRemote = () =>
	useEnv({
		LLM_ENABLED: 'true',
		LLM_BASE_URL: `https://${REMOTE}`,
		LLM_ALLOWED_HOSTS: REMOTE
	} as unknown as NodeJS.ProcessEnv);

beforeEach(async () => {
	[member, other] = [await makeMember(), await makeMember()];
});
afterEach(async () => {
	vi.unstubAllEnvs();
	await closeFakeHosts();
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

/** A model that is asked, and answers only when let go. */
async function slowModel() {
	let asked = () => {};
	const wasAsked = new Promise<void>((resolve) => (asked = resolve));
	let left = () => {};
	const wasLeft = new Promise<void>((resolve) => (left = resolve));
	const host = await fakeHost({
		'/api/version': version,
		'/api/tags': tags(),
		'/api/chat': (_req, res) => {
			res.once('close', left);
			asked();
		}
	});
	useEnv(envFor(host));
	return { wasAsked, wasLeft };
}

it('turned off while the model works: its call is cut, and the next question is not asked', async () => {
	const { wasAsked, wasLeft } = await slowModel();
	const running = await send(POST, member, QUESTION);
	await wasAsked;
	expect((await send(PUT, member, { use: 'off' })).status).toBe(204);
	await wasLeft;
	expect(await answerOf(running)).toEqual({ kind: 'cancelled' });
	expect(await answerOf(await send(POST, member, QUESTION))).toEqual({ kind: 'off' });
	expect([await choiceOf(member), await choiceOf(other)]).toEqual(['off', null]);
	expect(await readAssistantAccess(other)).toEqual({ state: 'on', host: null });
});

it("leaves another member's running question alone", async () => {
	const { wasAsked } = await slowModel();
	const running = await send(POST, member, QUESTION);
	await wasAsked;
	await send(PUT, other, { use: 'off' });
	const early = Symbol('still running');
	const wait = new Promise((resolve) => setTimeout(() => resolve(early), 200));
	const answer = answerOf(running);
	expect(await Promise.race([answer, wait])).toBe(early);
	cancelAssistant(member);
	expect(await answer).toEqual({ kind: 'cancelled' });
});

it('keeps an agreement to the longest host name there is, twice over, for that host alone', async () => {
	useRemote();
	expect(await answerOf(await send(POST, member, QUESTION))).toEqual({ kind: 'ask', host: REMOTE });
	for (let i = 0; i < 2; i++)
		expect((await send(PUT, member, { use: 'on', host: REMOTE })).status).toBe(204);
	expect(await choiceOf(member)).toBe(`host:${REMOTE}`);
	expect(await readAssistantAccess(member)).toEqual({ state: 'on', host: REMOTE });
	expect(await readAssistantAccess(other)).toEqual({ state: 'ask', host: REMOTE });

	vi.stubEnv('LLM_BASE_URL', 'https://elsewhere.example');
	vi.stubEnv('LLM_ALLOWED_HOSTS', 'elsewhere.example');
	expect(await readAssistantAccess(member)).toEqual({ state: 'ask', host: 'elsewhere.example' });
});

it('asks nothing for an account deleted since its request was let in', async () => {
	await slowModel();
	await prisma.user.delete({ where: { id: member } });
	expect(await answerOf(await send(POST, member, QUESTION))).toEqual({ kind: 'off' });
	expect((await send(PUT, member, { use: 'on' })).status).toBe(204);
});
