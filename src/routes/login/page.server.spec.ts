import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTRIBUTE, EVENT } from '$lib/server/logging/names';

vi.hoisted(() => {
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});

/**
 * Every line the action writes, the order of each line against the limiter's record, and the
 * response headers of the LAST request (#876), lowercased as SvelteKit stores them.
 */
const captured = vi.hoisted(() => ({
	events: [] as unknown[],
	order: [] as string[],
	headers: {} as Record<string, string>
}));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: unknown) => {
		captured.events.push(event);
		captured.order.push('log');
	}
}));

const db = vi.hoisted(() => {
	const prisma = {
		user: {
			// `load` calls isSelfRegistrationOpen(), which counts users. Non-zero so these cases
			// exercise an ordinary claimed instance rather than the bootstrap state.
			count: vi.fn(async () => 1),
			findUnique: vi.fn(),
			updateMany: vi.fn()
		},
		session: {
			create: vi.fn()
		},
		category: {
			findMany: vi.fn(),
			createMany: vi.fn()
		},
		categoryNatureMapping: {
			findMany: vi.fn(),
			createMany: vi.fn()
		},
		// `createSession` writes inside a transaction (#923); the fake runs it against itself.
		$transaction: vi.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(prisma))
	};
	return { prisma };
});

/**
 * `user.updateMany` answers two claims on the password step: the seeding's (`count: 0`, already
 * seeded) and the compare-and-set that the verified hash is still the password (#923, `count: 1`).
 * `createSession` then asks whether the account is active (#2032).
 */
function answerUserUpdateMany(args: { data: Record<string, unknown> }) {
	return { count: 'passwordHash' in args.data || 'suspendedAt' in args.data ? 1 : 0 };
}

/** The claim every admitted attempt holds, so a settle can be matched to it. */
const CLAIM = vi.hoisted(() => ({ id: 'claim-1' }));
const rateLimit = vi.hoisted(() => ({
	claimLoginAttempt: vi.fn(
		async (): Promise<{ claim: { id: string } } | { trip: { counter: string } }> => {
			captured.order.push('claim');
			return { claim: CLAIM };
		}
	),
	settleAttempt: vi.fn(async (_claim: { id: string }, credentialWrong: boolean) => {
		captured.order.push(`settle:${credentialWrong}`);
	})
}));

const mfaChallenge = vi.hoisted(() => ({
	createMfaChallenge: vi.fn(async () => undefined)
}));

vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));
// #1192: the member's security rows are asserted against a real engine in
// `securityEvents.db-smoke.ts`; this fake has no such table, so the writer is stubbed here.
vi.mock('$lib/server/auth/securityEvents', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/auth/securityEvents')>()),
	recordSecurityEvent: vi.fn(async () => {}),
	isNewBrowser: vi.fn(async () => false),
	noteFailedSignIn: vi.fn(),
	pruneSecurityEvents: vi.fn(async () => {}),
	readSecurityActivity: vi.fn(async () => ({ rows: [], retentionDays: 180 }))
}));
// The rest of the module stays real: the log pseudonyms read the limiter's secret and prefix.
vi.mock('$lib/server/auth/rateLimit', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/auth/rateLimit')>()),
	...rateLimit
}));
vi.mock('$lib/server/auth/mfaChallenge', () => mfaChallenge);

const { hashPassword } = await import('$lib/server/auth');
const { actions, load } = await import('./+page.server');
const pseudonym = await import('$lib/server/logging/pseudonym');
const m = await import('$lib/paraglide/messages');

describe('/login action', () => {
	it('connecte avec un mot de passe valide sans retourner passwordHash', async () => {
		expect.assertions(6);

		const passwordHash = await hashPassword('mot-de-passe-long');
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		db.prisma.session.create.mockResolvedValue({ id: 'session-a' });
		// ensureDefaultCategoriesSeeded calls user.updateMany; count:0 = already seeded, no-op.
		db.prisma.user.updateMany.mockImplementation(async (args) => answerUserUpdateMany(args));
		const cookies = { get: vi.fn(), set: vi.fn() };

		await expect(
			runLogin(cookies, {
				email: 'a@example.test',
				password: 'mot-de-passe-long'
			})
		).rejects.toMatchObject({ status: 303 });

		expect(db.prisma.user.findUnique).toHaveBeenCalledWith({
			where: { email: 'a@example.test' },
			select: {
				id: true,
				email: true,
				passwordHash: true,
				totpEnabled: true,
				forcePasswordChange: true,
				temporaryPasswordExpiresAt: true,
				suspendedAt: true
			}
		});
		expect(db.prisma.session.create.mock.calls[0][0].data).toMatchObject({
			browser: 'firefox',
			os: 'linux'
		});
		expect(cookies.set).toHaveBeenCalled();
		expect(JSON.stringify(db.prisma.session.create.mock.calls[0][0])).not.toContain(
			'mot-de-passe-long'
		);
		expect(JSON.stringify(db.prisma.session.create.mock.calls[0][0])).not.toContain(passwordHash);
	});

	it('échoue avec un message générique sur mauvais mot de passe et enregistre la tentative', async () => {
		expect.assertions(4);

		const passwordHash = await hashPassword('mot-de-passe-long');
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});

		const result = await runLogin(
			{ get: vi.fn(), set: vi.fn() },
			{
				email: 'a@example.test',
				password: 'mauvais-mot-de-passe'
			}
		);

		expect(result.status).toBe(400);
		expect(result.data.error).toBe('Identifiants invalides');
		expect(JSON.stringify(result.data)).not.toContain('a@example.test');
		expect(rateLimit.settleAttempt.mock.calls).toEqual([[CLAIM, true]]);
	});

	it('échoue avec le même message générique pour un email inexistant (anti-énumération)', async () => {
		expect.assertions(2);

		db.prisma.user.findUnique.mockResolvedValue(null);

		const result = await runLogin(
			{ get: vi.fn(), set: vi.fn() },
			{
				email: 'inconnu@example.test',
				password: 'peu-importe-le-mot-de-passe'
			}
		);

		expect(result.status).toBe(400);
		expect(result.data.error).toBe('Identifiants invalides');
	});

	it("normalise la casse de l'email pour la clé de rate-limit (même clé que la version minuscule)", async () => {
		expect.assertions(2);

		db.prisma.user.findUnique.mockResolvedValue(null);

		await runLogin(
			{ get: vi.fn(), set: vi.fn() },
			{
				email: ' A@Example.TEST ',
				password: 'peu-importe-le-mot-de-passe'
			}
		);

		expect(rateLimit.claimLoginAttempt).toHaveBeenCalledWith('a@example.test', expect.any(String));
		expect(db.prisma.user.findUnique).toHaveBeenCalledWith({
			where: { email: 'a@example.test' },
			select: {
				id: true,
				email: true,
				passwordHash: true,
				totpEnabled: true,
				forcePasswordChange: true,
				temporaryPasswordExpiresAt: true,
				suspendedAt: true
			}
		});
	});

	it('bloque après trop de tentatives sans révéler que le compte existe', async () => {
		expect.assertions(2);

		rateLimit.claimLoginAttempt.mockResolvedValueOnce({ trip: { counter: 'subject' } });

		const result = await runLogin(
			{ get: vi.fn(), set: vi.fn() },
			{
				email: 'a@example.test',
				password: 'peu-importe'
			}
		);

		expect(result.status).toBe(400);
		expect(result.data.error).toBe('Trop de tentatives. Réessayez dans quelques minutes.');
	});

	it('redirige vers /login/verify-totp sans créer de session quand le TOTP est actif', async () => {
		expect.assertions(4);
		vi.clearAllMocks();

		const passwordHash = await hashPassword('mot-de-passe-long');
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash,
			totpEnabled: true
		});
		const cookies = { get: vi.fn(), set: vi.fn() };

		await expect(
			runLogin(cookies, {
				email: 'a@example.test',
				password: 'mot-de-passe-long'
			})
		).rejects.toMatchObject({
			status: 303,
			location: expect.stringContaining('/login/verify-totp')
		});

		expect(mfaChallenge.createMfaChallenge).toHaveBeenCalledWith(
			'user-a',
			{ passwordHash, totpEnabled: true },
			cookies
		);
		expect(db.prisma.session.create).not.toHaveBeenCalled();
		expect(cookies.set).not.toHaveBeenCalled();
	});
});

async function runLogin(
	cookies: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> },
	input: Record<string, string>,
	ip = '127.0.0.1'
) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);
	const headers: Record<string, string> = {};
	captured.headers = headers;

	return (await (
		actions.default as unknown as (event: {
			cookies: typeof cookies;
			getClientAddress: () => string;
			request: Request;
			setHeaders: (set: Record<string, string>) => void;
			url: URL;
		}) => Promise<unknown>
	)({
		cookies,
		getClientAddress: () => ip,
		setHeaders: (set) => setHeadersLikeKit(headers, set),
		request: new Request('http://localhost/login', {
			// #1640: each sign-in door hands its own request's user agent to `createSession`.
			headers: {
				'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0'
			},
			method: 'POST',
			body: formData
		}),
		url: new URL('http://localhost/login')
	})) as { status: number; data: { error: string } };
}

describe('/login load: the closed-registration notice', () => {
	// /register bounced here with nothing, and a silent bounce reads as a broken link rather than
	// as a policy. The reason travels in the query string now.
	it('surfaces the notice /register redirected with', async () => {
		expect.assertions(1);
		const result = await runLoad('http://localhost/login?notice=registration_closed');
		expect(result.notice).toBe('registration_closed');
	});

	it('surfaces the one a deleted account leaves when its bank consent was not withdrawn (#832)', async () => {
		expect.assertions(1);
		const result = await runLoad('http://localhost/login?notice=bank_consent_kept');
		expect(result.notice).toBe('bank_consent_kept');
	});

	it('is null when there is no notice', async () => {
		expect.assertions(1);
		const result = await runLoad('http://localhost/login');
		expect(result.notice).toBeNull();
	});

	// ALLOWLISTED, not reflected. The parameter selects a catalogue message and its value is never
	// rendered, because a reflected parameter above a real password field is how a phishing link
	// puts its own sentence on a page the visitor trusts.
	it.each([
		'<script>alert(1)</script>',
		'Your session expired, re-enter your card number',
		'registration_closed_extra'
	])('refuses an unknown notice value: %s', async (value) => {
		expect.assertions(1);
		const result = await runLoad(`http://localhost/login?notice=${encodeURIComponent(value)}`);
		expect(result.notice).toBeNull();
	});

	// The inactivity reason (#221) is read from the session cookie, never from the query string:
	// a link naming it, in any spelling, puts nothing on the page. That the cookie of a session
	// ended by inactivity does produce it is `e2e/session-idle.spec.ts`, against the build.
	it.each(['signed_out_idle', 'signedOutIdle', 'idle'])(
		'a query string cannot claim the inactivity reason: %s',
		async (value) => {
			expect.assertions(1);
			const result = await runLoad(`http://localhost/login?notice=${value}&${value}=true`);
			expect(result.signedOutIdle).toBe(false);
		}
	);
});

type LoadResult = { notice: string | null; signedOutIdle: boolean };

/** The load for a browser holding no session cookie. */
async function runLoad(url: string): Promise<LoadResult> {
	return (await (
		load as unknown as (event: {
			cookies: { get: () => undefined };
			locals: { user: null };
			url: URL;
		}) => Promise<LoadResult>
	)({
		cookies: { get: () => undefined },
		locals: { user: null },
		url: new URL(url)
	})) as LoadResult;
}

/**
 * One security event per outcome of the password step (L3 contract). Expected pseudonyms come
 * from the production functions; the subnet width from the ruling (32 for IPv4, the configured
 * prefix for IPv6), never from `logSubnet`, which the implementation calls. The limiter only says
 * which counter tripped (`auth/rateLimit.spec.ts`); the route writes the refusal's line.
 */
describe('/login action: security events (L3)', () => {
	const IP = '127.0.0.1';
	const V6 = '2001:db8:aa:bb00::1';
	const PASSWORD = 'mot-de-passe-long';
	/** The answer every refused credential got before L3, from the tests above. */
	const REFUSED = { status: 400, data: { error: 'Identifiants invalides' } };

	let passwordHash: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		captured.events.length = 0;
		captured.order.length = 0;
		passwordHash ??= await hashPassword(PASSWORD);
		db.prisma.session.create.mockResolvedValue({ id: 'session-a' });
		db.prisma.user.updateMany.mockImplementation(async (args) => answerUserUpdateMany(args));
	});
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	function passwordStepFailure(reason: string, userId?: string, ip = IP, width = 32) {
		return {
			event: EVENT.authnLoginFail,
			attributes: {
				[ATTRIBUTE.authnStep]: 'password',
				[ATTRIBUTE.authnReason]: reason,
				...(userId === undefined
					? {}
					: { [ATTRIBUTE.userPseudonym]: pseudonym.logUserPseudonym(userId) }),
				[ATTRIBUTE.clientPseudonym]: pseudonym.logPseudonym(ip),
				[ATTRIBUTE.clientSubnetPseudonym]: pseudonym.logSubnetPseudonym(ip),
				[ATTRIBUTE.clientSubnetPrefixLength]: width
			}
		};
	}

	/** The one line written, or a throw naming how many were. */
	function onlyAttributes(): Record<string, unknown> {
		if (captured.events.length !== 1) {
			throw new Error(`expected one event, the action wrote ${captured.events.length}`);
		}
		return (captured.events[0] as { attributes: Record<string, unknown> }).attributes;
	}

	/** The redirect status a successful step throws, or what it returned instead. */
	async function outcome(run: Promise<unknown>): Promise<unknown> {
		return run.then(
			(returned) => returned,
			(thrown: { status?: number }) => thrown.status
		);
	}

	function signIn(password: string, ip = IP) {
		return runLogin({ get: vi.fn(), set: vi.fn() }, { email: 'a@example.test', password }, ip);
	}

	it('an unknown account logs one password-step failure with the address and its subnet', async () => {
		db.prisma.user.findUnique.mockResolvedValue(null);
		await signIn('peu-importe-le-mot-de-passe');
		expect(captured.events).toEqual([passwordStepFailure('unknown_account')]);
	});

	// The first element calibrates the reading: a key the line carries does read as present.
	it('an unknown-account failure carries no user field', async () => {
		db.prisma.user.findUnique.mockResolvedValue(null);
		await signIn('peu-importe-le-mot-de-passe');
		const attributes = onlyAttributes();
		expect([
			Object.hasOwn(attributes, ATTRIBUTE.clientPseudonym),
			Object.hasOwn(attributes, ATTRIBUTE.userPseudonym)
		]).toEqual([true, false]);
	});

	// F5: the fake answers as `utf8mb4_unicode_ci` does, resolving an accented spelling to the account
	// registered without the accent. Red: the right password signs in (303) under a spelling with a
	// counter of its own. Green: an unknown account, refused and counted like one.
	it('a row the lookup resolved under another spelling is refused as an unknown account', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		const answer = await outcome(
			runLogin({ get: vi.fn(), set: vi.fn() }, { email: 'á@example.test', password: PASSWORD }, IP)
		);
		expect(answer).toMatchObject({ status: 400, data: { error: 'Identifiants invalides' } });
		expect(captured.events).toEqual([passwordStepFailure('unknown_account')]);
		expect(rateLimit.settleAttempt.mock.calls.at(-1)).toEqual([CLAIM, true]);
	});

	// The other side of the byte check: it compares the NORMALIZED post, so case and surrounding
	// spaces still sign in. Red if the check reads the raw field: every account typed in upper case
	// would be refused while the accented-spelling test above stays green.
	it('an email typed in another case and with spaces still signs in', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		const answer = await outcome(
			runLogin(
				{ get: vi.fn(), set: vi.fn() },
				{ email: ' A@Example.TEST ', password: PASSWORD },
				IP
			)
		);
		expect(answer).toBe(303);
	});

	it('a wrong password logs one password-step failure naming the user by pseudonym', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		await signIn('mauvais-mot-de-passe');
		expect(captured.events).toEqual([passwordStepFailure('wrong_password', 'user-a')]);
	});

	// 48 is not the default, so a width written as 56 or 32 fails here.
	it('an IPv6 wrong password carries the configured width and the label at that width', async () => {
		vi.stubEnv('BP_RATE_LIMIT_IPV6_PREFIX', '48');
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		await signIn('mauvais-mot-de-passe', V6);
		expect(captured.events).toEqual([passwordStepFailure('wrong_password', 'user-a', V6, 48)]);
	});

	// #923: the password changed while bcrypt ran, so the compare-and-set claims no row.
	it('a sign-in superseded by a password change logs one failure with reason superseded', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		db.prisma.user.updateMany.mockResolvedValue({ count: 0 });
		const result = await signIn(PASSWORD);
		expect({ status: result.status, events: captured.events }).toEqual({
			status: 400,
			events: [passwordStepFailure('superseded', 'user-a')]
		});
	});

	// #1429: still good when it was read, ended when the session was written, by another sign-in.
	it('a temporary password ended meanwhile opens nothing and is logged as such, unmarked', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash,
			forcePasswordChange: true,
			temporaryPasswordExpiresAt: new Date(Date.now() + 60_000)
		});
		// The password still stands and is temporary; neither write finds it in its time.
		db.prisma.user.updateMany.mockImplementation(async (args) => {
			const waiting = args.where.forcePasswordChange && !args.where.temporaryPasswordExpiresAt;
			return waiting ? { count: 1 } : answerUserUpdateMany(args);
		});
		const result = await signIn(PASSWORD);
		expect({ result, events: captured.events, headers: captured.headers }).toEqual({
			result: { status: 400, data: { error: m.login_error_temporary_password_ended() } },
			events: [passwordStepFailure('temporary_password_ended', 'user-a')],
			headers: {}
		});
	});

	it('a success without a second factor logs one login success with the factor password', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash,
			totpEnabled: false
		});
		const status = await outcome(signIn(PASSWORD));
		expect({ status, events: captured.events }).toEqual({
			status: 303,
			events: [
				{
					event: EVENT.authnLoginSuccess,
					attributes: {
						[ATTRIBUTE.userPseudonym]: pseudonym.logUserPseudonym('user-a'),
						[ATTRIBUTE.authnFactor]: 'password',
						[ATTRIBUTE.clientPseudonym]: pseudonym.logPseudonym(IP)
					}
				}
			]
		});
	});

	// Invariant 1 at run time. The first element calibrates the reading.
	it('a login success carries no subnet label and no width', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash,
			totpEnabled: false
		});
		await outcome(signIn(PASSWORD));
		const attributes = onlyAttributes();
		expect([
			Object.hasOwn(attributes, ATTRIBUTE.clientPseudonym),
			Object.hasOwn(attributes, ATTRIBUTE.clientSubnetPseudonym),
			Object.hasOwn(attributes, ATTRIBUTE.clientSubnetPrefixLength)
		]).toEqual([true, false, false]);
	});

	it('a password accepted on an account with 2FA logs one second-factor-required event', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash,
			totpEnabled: true
		});
		const status = await outcome(signIn(PASSWORD));
		expect({ status, events: captured.events }).toEqual({
			status: 303,
			events: [
				{
					event: EVENT.authnSecondFactorRequired,
					attributes: {
						[ATTRIBUTE.userPseudonym]: pseudonym.logUserPseudonym('user-a'),
						[ATTRIBUTE.clientPseudonym]: pseudonym.logPseudonym(IP)
					}
				}
			]
		});
	});

	it('a second-factor-required event carries no subnet label and no width', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash,
			totpEnabled: true
		});
		await outcome(signIn(PASSWORD));
		const attributes = onlyAttributes();
		expect([
			Object.hasOwn(attributes, ATTRIBUTE.clientPseudonym),
			Object.hasOwn(attributes, ATTRIBUTE.clientSubnetPseudonym),
			Object.hasOwn(attributes, ATTRIBUTE.clientSubnetPrefixLength)
		]).toEqual([true, false, false]);
	});

	it('a malformed form, with an empty password, logs nothing: no credential was checked', async () => {
		const result = await signIn('');
		expect({ status: result.status, events: captured.events }).toEqual({ status: 400, events: [] });
	});

	// The limiter decides and the route logs (design note point 2). Each counter in turn, so a
	// counter written as a constant fails two of the three rows. No user: the account is not looked up.
	it.each(['address', 'subject', 'both'] as const)(
		'a limiter refusal by the %s counter logs one rate-limit event naming that counter, and answers as before',
		async (counter) => {
			rateLimit.claimLoginAttempt.mockResolvedValueOnce({ trip: { counter } });
			const result = await signIn(PASSWORD);
			expect({
				answer: { status: result.status, data: result.data },
				events: captured.events
			}).toEqual({
				answer: {
					status: 400,
					data: { error: 'Trop de tentatives. Réessayez dans quelques minutes.' }
				},
				events: [
					{
						event: EVENT.rateLimitExceeded,
						attributes: {
							[ATTRIBUTE.rateLimitKind]: 'LOGIN',
							[ATTRIBUTE.rateLimitCounter]: counter,
							[ATTRIBUTE.clientPseudonym]: pseudonym.logPseudonym(IP),
							[ATTRIBUTE.clientSubnetPseudonym]: pseudonym.logSubnetPseudonym(IP),
							[ATTRIBUTE.clientSubnetPrefixLength]: 32
						}
					}
				]
			});
		}
	);

	it('a limiter refusal names no user', async () => {
		rateLimit.claimLoginAttempt.mockResolvedValueOnce({ trip: { counter: 'subject' } });
		await signIn(PASSWORD);
		const attributes = onlyAttributes();
		expect([
			Object.hasOwn(attributes, ATTRIBUTE.clientPseudonym),
			Object.hasOwn(attributes, ATTRIBUTE.userPseudonym)
		]).toEqual([true, false]);
	});

	// Invariant 4: the wrong password and the unknown account answer alike, and as they did before.
	it('logging leaves the answer unchanged: a wrong password and an unknown account answer alike', async () => {
		db.prisma.user.findUnique.mockResolvedValueOnce({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		const wrong = await signIn('mauvais-mot-de-passe');
		db.prisma.user.findUnique.mockResolvedValueOnce(null);
		const unknown = await signIn('mauvais-mot-de-passe');
		expect([
			{ status: wrong.status, data: wrong.data },
			{ status: unknown.status, data: unknown.data }
		]).toEqual([REFUSED, REFUSED]);
	});

	// Design note point 5: the pseudonym throws on a value that is not an address, so it must be
	// taken after the record. Whether the action then throws is the helper's; the record is not.
	it('a failure from a client whose address cannot be read is still recorded', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		// Not `undefined`, which the helper's default would replace with an address.
		await outcome(signIn('mauvais-mot-de-passe', 'not-an-address'));
		expect({
			claimed: rateLimit.claimLoginAttempt.mock.calls,
			settled: rateLimit.settleAttempt.mock.calls
		}).toEqual({ claimed: [['a@example.test', 'not-an-address']], settled: [[CLAIM, true]] });
	});

	// Invariant 5 (#869): the pseudonym, and so the line, comes after the limiter record. The row is
	// written by the claim, before the account is looked up, and kept by the settle after the line.
	it.each([
		['a wrong password', () => ({ id: 'user-a', email: 'a@example.test', passwordHash })],
		['an unknown account', () => null]
	])('%s is logged after the attempt is recorded', async (_label, account) => {
		db.prisma.user.findUnique.mockResolvedValue(account());
		await signIn('mauvais-mot-de-passe');
		expect(captured.order).toEqual(['claim', 'log', 'settle:true']);
	});

	// Separates « a superseded sign-in reads as the wrong password it is » from « it costs nothing »:
	// the password that bcrypt checked is no longer the account's (#923).
	it('a sign-in superseded by a password change keeps its attempt', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		db.prisma.user.updateMany.mockResolvedValue({ count: 0 });
		await signIn(PASSWORD);
		expect(rateLimit.settleAttempt.mock.calls).toEqual([[CLAIM, true]]);
	});

	// Separates « a correct password releases its claim » from « every claim is kept », which would
	// turn five honest sign-ins into a lockout. Both exits are redirects, so the release is the
	// `finally`'s.
	it.each([
		['without a second factor', false],
		['with a second factor', true]
	])('a correct password %s releases its attempt', async (_label, totpEnabled) => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash,
			totpEnabled
		});
		expect(await outcome(signIn(PASSWORD))).toBe(303);
		expect(rateLimit.settleAttempt.mock.calls).toEqual([[CLAIM, false]]);
	});

	// Separates « a refused claim settles nothing » from « it settles a claim it never held ».
	it('a limiter refusal settles nothing', async () => {
		rateLimit.claimLoginAttempt.mockResolvedValueOnce({ trip: { counter: 'subject' } });
		await signIn(PASSWORD);
		expect(rateLimit.settleAttempt).not.toHaveBeenCalled();
	});
});

/**
 * `event.setHeaders` as SvelteKit 2.70 implements it (`runtime/server/respond.js`): names stored
 * lowercased, and a second set of the same name in one request throws rather than overwriting.
 */
function setHeadersLikeKit(headers: Record<string, string>, set: Record<string, string>): void {
	for (const [name, value] of Object.entries(set)) {
		const lower = name.toLowerCase();
		if (lower in headers) throw new Error(`"${name}" header is already set`);
		headers[lower] = value;
	}
}

/**
 * #876: the header a proxy ban tool reads. It marks a refusal of a credential THIS request sent,
 * and nothing else. The name and value are written literally: they are the contract an operator's
 * filter matches, so a renamed constant must fail here rather than move both sides.
 */
describe('/login action: the sign-in refusal header (#876)', () => {
	const PASSWORD = 'mot-de-passe-long';
	const MARKED = { 'budgetpilot-sign-in': 'refused' };
	let passwordHash: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		captured.events.length = 0;
		captured.order.length = 0;
		passwordHash ??= await hashPassword(PASSWORD);
		db.prisma.session.create.mockResolvedValue({ id: 'session-a' });
		db.prisma.user.updateMany.mockImplementation(async (args) => answerUserUpdateMany(args));
	});

	async function headersAfter(input: Record<string, string>): Promise<Record<string, string>> {
		await runLogin({ get: vi.fn(), set: vi.fn() }, input).catch(() => undefined);
		return captured.headers;
	}

	const signIn = (password: string) => headersAfter({ email: 'a@example.test', password });

	it('an unknown account is marked', async () => {
		db.prisma.user.findUnique.mockResolvedValue(null);
		expect(await signIn('peu-importe')).toEqual(MARKED);
	});

	it('a wrong password is marked', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		expect(await signIn('mauvais-mot-de-passe')).toEqual(MARKED);
	});

	// Class 2 (#854): `superseded` answers with the invalid-credentials body, so an absent header
	// would tell the client its password was right and changed meanwhile.
	it('a sign-in superseded by a password change is marked, like the wrong password it reads as', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		db.prisma.user.updateMany.mockResolvedValue({ count: 0 });
		expect(await signIn(PASSWORD)).toEqual(MARKED);
	});

	it('an unknown account and a wrong password get the same status, body and headers', async () => {
		db.prisma.user.findUnique.mockResolvedValueOnce({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		const wrong = await runLogin(
			{ get: vi.fn(), set: vi.fn() },
			{ email: 'a@example.test', password: 'mauvais-mot-de-passe' }
		);
		const wrongHeaders = captured.headers;
		db.prisma.user.findUnique.mockResolvedValueOnce(null);
		const unknown = await runLogin(
			{ get: vi.fn(), set: vi.fn() },
			{ email: 'a@example.test', password: 'mauvais-mot-de-passe' }
		);
		expect([
			{ status: wrong.status, data: wrong.data, headers: wrongHeaders },
			{ status: unknown.status, data: unknown.data, headers: captured.headers }
		]).toEqual([
			{ status: 400, data: { error: 'Identifiants invalides' }, headers: MARKED },
			{ status: 400, data: { error: 'Identifiants invalides' }, headers: MARKED }
		]);
	});

	// The pseudonym throws on a value that is not an address, so the line is never written; the
	// proxy holds the raw address, and the mark must not depend on the line.
	it('a wrong password from a client whose address the log cannot read is still marked', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash
		});
		await runLogin(
			{ get: vi.fn(), set: vi.fn() },
			{ email: 'a@example.test', password: 'mauvais-mot-de-passe' },
			'not-an-address'
		).catch(() => undefined);
		expect({ events: captured.events.length, headers: captured.headers }).toEqual({
			events: 0,
			headers: MARKED
		});
	});

	it('a success without a second factor is not marked', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash,
			totpEnabled: false
		});
		expect(await signIn(PASSWORD)).toEqual({});
	});

	it('a password accepted on an account with 2FA is not marked', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			id: 'user-a',
			email: 'a@example.test',
			passwordHash,
			totpEnabled: true
		});
		expect(await signIn(PASSWORD)).toEqual({});
	});

	// No credential was judged: the client knows its own input was malformed.
	it.each([
		['an empty password', { email: 'a@example.test', password: '' }],
		['an email that does not validate', { email: 'pas-une-adresse', password: PASSWORD }]
	])('%s is not marked', async (_label, input) => {
		expect(await headersAfter(input)).toEqual({});
	});

	// Pass F1 on the design note: the limiter counts a subscriber bucket (an IPv6 /56, or the proxy
	// itself when TRUSTED_PROXIES is unset) while the proxy bans one raw address, so a marked
	// limiter refusal would ban whoever shares the bucket. A limiter refusal judges no credential.
	it.each(['address', 'subject', 'both'] as const)(
		'a limiter refusal by the %s counter is not marked',
		async (counter) => {
			rateLimit.claimLoginAttempt.mockResolvedValueOnce({ trip: { counter } });
			expect(await signIn(PASSWORD)).toEqual({});
		}
	);
});
