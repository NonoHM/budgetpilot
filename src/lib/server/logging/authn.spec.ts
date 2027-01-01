import { beforeEach, describe, expect, it, vi } from 'vitest';

const logged: unknown[] = vi.hoisted(() => []);
vi.mock('$lib/server/logging', () => ({ log: (event: unknown) => logged.push(event) }));

const authn = await import('./authn');
const { logApiRefused, logScopeRefused } = await import('./authz');
const { logPseudonym, logSubnet, logUserPseudonym } = await import('./pseudonym');
const { REGISTRY } = await import('./events');

/**
 * What an account and its access tokens leave in the log (#938, #1082, #1951). Wire names are
 * literals, as in `data.spec.ts`: a constant renamed in names.ts must turn these red.
 */

const MEMBER = 'clauthnmemberrawid00000001';
const TOKEN = 'clauthntokenrowid000000001';
const IP = '203.0.113.10';
const user = { 'budgetpilot.user.pseudonym': logUserPseudonym(MEMBER) };
const client = { 'budgetpilot.client.pseudonym': logPseudonym(IP) };
const attacker = {
	...client,
	'budgetpilot.client.subnet_pseudonym': logSubnet(IP).pseudonym,
	'budgetpilot.client.subnet_prefix_length': logSubnet(IP).prefixLength
};
const token = { 'budgetpilot.token.id': TOKEN };

beforeEach(() => {
	logged.length = 0;
});

describe('how an account signs in (#938, #1082)', () => {
	it('a password change says where it was made, and the address only by mail, where no line before has it', () => {
		authn.logPasswordResetByMail(IP, MEMBER);
		expect(logged.splice(0)).toEqual([
			{
				event: 'authn_password_change',
				attributes: { ...client, ...user, 'budgetpilot.authn.change': 'reset_by_mail' }
			}
		]);
		authn.logPasswordChanged(MEMBER, 'settings');
		authn.logPasswordChanged(MEMBER, 'temporary_password');
		expect(logged).toEqual(
			['settings', 'temporary_password'].map((change) => ({
				event: 'authn_password_change',
				attributes: { ...user, 'budgetpilot.authn.change': change }
			}))
		);
	});

	it('a second-factor change says which', () => {
		for (const change of ['enabled', 'replaced', 'disabled'] as const) {
			authn.logSecondFactorChanged(MEMBER, change);
		}
		expect(logged).toEqual(
			['enabled', 'replaced', 'disabled'].map((change) => ({
				event: 'budgetpilot.authn.second_factor_change',
				attributes: { ...user, 'budgetpilot.authn.change': change }
			}))
		);
	});

	it('ended sessions are counted, and none writes nothing', () => {
		authn.logSessionsRevoked(MEMBER, 0);
		authn.logSessionsRevoked(MEMBER, 3);
		expect(logged).toEqual([
			{
				event: 'budgetpilot.session.revoked',
				attributes: { ...user, 'budgetpilot.session.count': 3 }
			}
		]);
	});
});

describe('which access token (#1951)', () => {
	it('is on the line of its creation, its use, its end and its replay', () => {
		authn.logAccessTokenCreated(IP, MEMBER, TOKEN);
		authn.logAccessTokenUsed(IP, { userId: MEMBER, tokenId: TOKEN, client: 'assistant' });
		authn.logAccessTokensRevoked(MEMBER, 'member', 1, TOKEN);
		authn.logAccessTokenRefused(IP, { reason: 'revoked', userId: MEMBER, tokenId: TOKEN });
		expect(logged).toEqual([
			{ event: 'authn_token_created', attributes: { ...client, ...user, ...token } },
			{
				event: 'budgetpilot.authn.token_used',
				attributes: { ...client, ...user, ...token, 'budgetpilot.api.client': 'assistant' }
			},
			{
				event: 'authn_token_revoked',
				attributes: {
					...user,
					'budgetpilot.token.revoked_by': 'member',
					'budgetpilot.token.count': 1,
					...token
				}
			},
			{ event: 'authn_token_reuse', attributes: { ...attacker, ...user, ...token } }
		]);
	});

	it('is on a refusal when it is known, and absent otherwise', () => {
		authn.logAccessTokenRefused(IP, { reason: 'expired', userId: MEMBER, tokenId: TOKEN });
		authn.logAccessTokenRefused(IP, { reason: 'unknown' });
		authn.logAccessTokensRevoked(MEMBER, 'other_sessions_ended', 2);
		expect(logged).toEqual([
			{
				event: 'budgetpilot.authn.token_refused',
				attributes: { ...attacker, ...user, ...token, 'budgetpilot.authn.reason': 'expired' }
			},
			{
				event: 'budgetpilot.authn.token_refused',
				attributes: { ...attacker, 'budgetpilot.authn.reason': 'unknown' }
			},
			{
				event: 'authn_token_revoked',
				attributes: {
					...user,
					'budgetpilot.token.revoked_by': 'other_sessions_ended',
					'budgetpilot.token.count': 2
				}
			}
		]);
	});

	it('is on a refused scope, and on a refused change', () => {
		logScopeRefused({ userId: MEMBER, tokenId: TOKEN });
		logApiRefused('assistants_read_only', { userId: MEMBER, tokenId: TOKEN });
		logApiRefused('assistants_off');
		expect(logged).toEqual([
			{
				event: 'authz_fail',
				attributes: { ...user, 'budgetpilot.authz.reason': 'scope_missing', ...token }
			},
			{
				event: 'budgetpilot.api.refused',
				attributes: { 'budgetpilot.api.reason': 'assistants_read_only', ...user, ...token }
			},
			{
				event: 'budgetpilot.api.refused',
				attributes: { 'budgetpilot.api.reason': 'assistants_off' }
			}
		]);
	});
});

describe('the registry rows', () => {
	it('one token cannot summarise away another, nor an assistant a script', () => {
		const floodBy = (name: keyof typeof REGISTRY) => REGISTRY[name].floodBy ?? [];
		for (const name of [
			'authn_token_reuse',
			'budgetpilot.authn.token_refused',
			'authz_fail',
			'budgetpilot.api.refused',
			'sensitive_create',
			'sensitive_update',
			'sensitive_delete'
		] as const) {
			expect([name, floodBy(name)]).toEqual([
				name,
				expect.arrayContaining(['budgetpilot.token.id'])
			]);
		}
		for (const name of ['sensitive_create', 'sensitive_update', 'sensitive_delete'] as const) {
			expect(floodBy(name)).toContain('budgetpilot.api.client');
		}
	});

	it('a change to how an account signs in is never summarised', () => {
		for (const name of [
			'authn_password_change',
			'budgetpilot.authn.second_factor_change',
			'budgetpilot.session.revoked'
		] as const) {
			expect([name, REGISTRY[name].flood]).toEqual([name, false]);
		}
	});
});
