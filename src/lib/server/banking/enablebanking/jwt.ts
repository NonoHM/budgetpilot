import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importPKCS8, SignJWT } from 'jose';
import { OperatorFacingError } from '../../operatorFacingError.ts';

/**
 * Enable Banking application JWT (RS256). Every API call is authenticated with a
 * short-lived token signed by the application's locally-generated private key —
 * there is no per-connection token in this scheme.
 *
 * Secrets discipline: the app id and private key come exclusively from env
 * (ENABLE_BANKING_APP_ID, and ENABLE_BANKING_PRIVATE_KEY OR
 * ENABLE_BANKING_PRIVATE_KEY_PATH — mutually exclusive), are never logged and never
 * appear in error messages.
 */

// Well below the provider's 24h maximum; a token is signed per request batch, not cached.
const JWT_TTL_SECONDS = 3600;
const JWT_ISSUER = 'enablebanking.com';
const JWT_AUDIENCE = 'api.enablebanking.com';

/**
 * The provider credentials are absent, contradictory or unreadable: an OPERATOR configuration
 * fault, not a provider or network one (#524).
 *
 * A distinct type rather than a plain `Error`, and the reason is what #524 measured: three call
 * sites already threw messages naming exactly which variable to set and which paths were tried, and
 * a bare `catch` in the route collapsed all of them into « La liste des banques est indisponible
 * pour le moment. Réessayez plus tard. » Waiting fixes none of these, so the screen was telling the
 * one person who could fix it to do the one thing that cannot.
 *
 * The `message` goes to the operator's log (#2022) and never reaches a user: `$lib/server/errors`
 * recognises the TYPE and hands the interface a code, which the interface turns into its own
 * sentence. That split is what lets the message keep naming the variable without leaking an English
 * internal string into a French screen (#277).
 *
 * Carries no key material by construction: every message below is a fixed text that names a
 * variable, never its value.
 */
export class EnableBankingConfigurationError extends OperatorFacingError {
	override name = 'EnableBankingConfigurationError';
}

export interface EnableBankingCredentialsConfig {
	appId: string;
	privateKeyPem: string;
}

/**
 * Reads the Enable Banking app credentials from env. Returns null when unconfigured
 * (callers must translate that into a safe, secret-free error). The private key comes
 * from ENABLE_BANKING_PRIVATE_KEY (inline PEM, literal "\n" sequences supported — the
 * usual way multi-line keys are stored in .env files) or from the file pointed to by
 * ENABLE_BANKING_PRIVATE_KEY_PATH. Setting both is a configuration error (throws):
 * silently preferring one could mask a stale copy of the other.
 */
export function getEnableBankingCredentials(
	env: NodeJS.ProcessEnv = process.env
): EnableBankingCredentialsConfig | null {
	const appId = env.ENABLE_BANKING_APP_ID?.trim();
	const inlineKey = env.ENABLE_BANKING_PRIVATE_KEY?.trim();
	const keyPath = env.ENABLE_BANKING_PRIVATE_KEY_PATH?.trim();

	if (inlineKey && keyPath) {
		throw new EnableBankingConfigurationError(
			'Set either ENABLE_BANKING_PRIVATE_KEY or ENABLE_BANKING_PRIVATE_KEY_PATH, not both'
		);
	}

	const privateKeyPem = keyPath
		? readPrivateKeyFile(keyPath)
		: (inlineKey?.replace(/\\n/g, '\n') ?? '');
	if (!appId || !privateKeyPem) return null;
	return { appId, privateKeyPem };
}

/**
 * Reads the PEM file referenced by ENABLE_BANKING_PRIVATE_KEY_PATH. A relative path is
 * tried against process.cwd() first, then against the project root located by walking
 * up from this module to the nearest package.json — cwd is not guaranteed to be the
 * project root across `npm run dev`, tests, and the Docker runtime. Errors name
 * the variable, never its value: a key pasted there by mistake would reach the log.
 */
function readPrivateKeyFile(rawPath: string): string {
	const candidates = privateKeyPathCandidates(rawPath);
	const found = candidates.find((candidate) => existsSync(candidate));
	if (!found) {
		throw new EnableBankingConfigurationError(
			'Enable Banking private key file not found: no file is at the path set in ENABLE_BANKING_PRIVATE_KEY_PATH'
		);
	}
	try {
		return readFileSync(found, 'utf8').trim();
	} catch {
		throw new EnableBankingConfigurationError(
			'Enable Banking private key file cannot be read by the app: check its owner and mode (ENABLE_BANKING_PRIVATE_KEY_PATH)'
		);
	}
}

/**
 * Where ENABLE_BANKING_PRIVATE_KEY_PATH may point, in the order the key is looked for. The single
 * definition: the strict secret-file check (#901) inspects the first of these that exists, which is
 * the file this module then reads, so the check and the read cannot be about two different files.
 */
export function privateKeyPathCandidates(rawPath: string): string[] {
	return isAbsolute(rawPath)
		? [rawPath]
		: [...new Set([resolve(process.cwd(), rawPath), resolve(resolveProjectRoot(), rawPath)])];
}

/** Nearest ancestor of this module containing a package.json; falls back to cwd. */
function resolveProjectRoot(): string {
	let dir = dirname(fileURLToPath(import.meta.url));
	while (true) {
		if (existsSync(join(dir, 'package.json'))) return dir;
		const parent = dirname(dir);
		if (parent === dir) return process.cwd();
		dir = parent;
	}
}

/** Signs a fresh application JWT. A PEM that is no PKCS8 RSA key is a configuration error. */
export async function createEnableBankingJwt(
	credentials: EnableBankingCredentialsConfig,
	now: Date = new Date()
): Promise<string> {
	const key = await importPKCS8(credentials.privateKeyPem, 'RS256').catch(() => {
		throw new EnableBankingConfigurationError(
			'The Enable Banking private key cannot be read: a PKCS8 PEM key is expected (ENABLE_BANKING_PRIVATE_KEY or ENABLE_BANKING_PRIVATE_KEY_PATH)'
		);
	});
	const issuedAt = Math.floor(now.getTime() / 1000);
	return await new SignJWT({})
		.setProtectedHeader({ typ: 'JWT', alg: 'RS256', kid: credentials.appId })
		.setIssuer(JWT_ISSUER)
		.setAudience(JWT_AUDIENCE)
		.setIssuedAt(issuedAt)
		.setExpirationTime(issuedAt + JWT_TTL_SECONDS)
		.sign(key);
}
