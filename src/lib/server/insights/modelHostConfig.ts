import { parseHostsCsv } from '$lib/server/hosts';
import { SETTINGS } from '$lib/server/env/settings';
import { OperatorFacingError } from '$lib/server/operatorFacingError';

/**
 * What the model connection is configured to reach, read from the environment and nothing else: the
 * switch, the host allowlist, the digest pin, and whether the host is on this machine (#967).
 *
 * Its own module, apart from `local-llm.ts`, because startup and the boot checks read these and must
 * not import the model door: `eslint.config.js` refuses any import of `local-llm` until a caller is
 * admitted by name (#1009). Nothing here opens a socket.
 */

export const DEFAULT_BASE_URL = 'http://127.0.0.1:11434';

const DEFAULT_ALLOWED_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
// host.docker.internal refers to the host machine itself from inside a Docker container:
// it isn't a remote server, so http: remains acceptable (Ollama doesn't serve TLS there).
const DEFAULT_HTTP_PERMITTED_HOSTS = [...DEFAULT_ALLOWED_HOSTS, 'host.docker.internal'];

/** The protocols the connection speaks: Ollama's own, and the one vLLM and llama.cpp share (#1995). */
export type LlmProvider = (typeof SETTINGS.LLM_PROVIDER.values)[number];

/** The protocol to speak, or `null` for a name that is neither, which leaves the connection off. */
export function llmProvider(env: NodeJS.ProcessEnv = process.env): LlmProvider | null {
	const wanted = env.LLM_PROVIDER ?? SETTINGS.LLM_PROVIDER.default;
	return SETTINGS.LLM_PROVIDER.values.find((value) => value === wanted) ?? null;
}

export function isLocalLlmEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.LLM_ENABLED === 'true' && llmProvider(env) !== null;
}

/** The key an OpenAI-compatible server may ask for, or `null`. An empty `.env` line is no key. */
export function llmApiKey(env: NodeJS.ProcessEnv): string | null {
	return env.BP_LLM_API_KEY?.trim() || null;
}

/**
 * Boot check for `BP_LLM_API_KEY`, whose value is never quoted. It must be what an HTTP header can
 * carry: anything else would make every request raise before it is sent, which reads as a stopped
 * server. And it never crosses a network in the clear (ASVS v5.0.0-12.3.1), as the mail password
 * does not.
 */
export function assertLlmApiKeyConfigured(env: NodeJS.ProcessEnv = process.env): void {
	const key = llmApiKey(env);
	if (key === null) return;
	if (!/^[\x21-\x7e]+$/.test(key)) {
		throw new OperatorFacingError(
			'BP_LLM_API_KEY holds a space, a line break or a character outside ASCII, which a request ' +
				'cannot carry. Copy the key again.'
		);
	}
	const sent = llmProvider(env) === 'openai-compatible' && remoteModelHost(env) !== null;
	if (sent && new URL(env.LLM_BASE_URL!).protocol === 'http:') {
		throw new OperatorFacingError(
			'BP_LLM_API_KEY would travel unencrypted to the host in LLM_BASE_URL, which is not on this ' +
				'machine. Give that server an https address, or remove the key.'
		);
	}
}

/**
 * What `/api/tags` prints for a model, and what `sha256sum` of its manifest prints (measured equal on
 * Ollama 0.32.5). Lowercase only, because the comparison is exact: a value that can never equal a
 * listed digest would refuse every generation, so it is refused at boot where the operator reads.
 */
export const MODEL_DIGEST = /^[0-9a-f]{64}$/;

/** The pinned digest, or `null` when none is set. An empty `.env` line is no pin. */
export function modelDigestPin(env: NodeJS.ProcessEnv): string | null {
	return env.BP_LLM_MODEL_DIGEST ? env.BP_LLM_MODEL_DIGEST : null;
}

/**
 * Boot check for `BP_LLM_MODEL_DIGEST` (#967): unset, empty, or a full digest. Refused with the
 * OpenAI-compatible protocol too, which lists no digest: the pin would refuse every generation.
 */
export function assertLlmModelDigestConfigured(env: NodeJS.ProcessEnv = process.env): void {
	const pin = modelDigestPin(env);
	if (pin === null) return;
	if (isLocalLlmEnabled(env) && llmProvider(env) !== 'ollama') {
		throw new OperatorFacingError(
			'BP_LLM_MODEL_DIGEST works with LLM_PROVIDER=ollama only: an OpenAI-compatible server lists ' +
				'no digest to compare it with. Remove it, and pin the model where that server starts.'
		);
	}
	if (MODEL_DIGEST.test(pin)) return;
	throw new OperatorFacingError(
		`BP_LLM_MODEL_DIGEST must be 64 lowercase hexadecimal characters, the digest the model ` +
			`server lists for LLM_MODEL (received ${pin.length} characters). \`ollama list\` prints ` +
			'only the first 12; docs/reference/ai-model.md shows how to read the whole digest.'
	);
}

function getAllowedHosts(env: NodeJS.ProcessEnv): string[] {
	const hosts = parseHostsCsv(env.LLM_ALLOWED_HOSTS);
	return hosts.length > 0 ? hosts : DEFAULT_ALLOWED_HOSTS;
}

// Internal hosts (Docker Compose network, host aliases...) where Ollama doesn't serve TLS:
// http: remains acceptable there in addition to the localhost/127.0.0.1/::1/host.docker.internal baseline.
// Nothing hardcoded here beyond that baseline: any additional host goes through the env var.
function getHttpPermittedHosts(env: NodeJS.ProcessEnv): string[] {
	return [...DEFAULT_HTTP_PERMITTED_HOSTS, ...parseHostsCsv(env.LLM_HTTP_PERMITTED_HOSTS)];
}

/**
 * The model host, when it is not on this machine and the connection would send to it (#967,
 * ANSSI-PA-102 R34); `null` when the connection is off or its base URL is refused, because nothing
 * is then sent anywhere. Startup names it, because whatever a feature sends the model leaves this
 * machine for it.
 *
 * Only the base URL's host is judged: the model host gets no redirect (`NO_REDIRECT` in `local-llm.ts`), so no other
 * allowlisted host is ever sent anything.
 *
 * « This machine » is the loopback names, `host.docker.internal`, and a SINGLE-LABEL name the
 * operator declares internal in `LLM_HTTP_PERMITTED_HOSTS`, which is how the AI overlay declares its
 * `ollama` container (a Compose service name has no dot). A dotted name or an address declared there
 * is still named: a declaration that plain http is acceptable is not proof the host is local. The
 * known limit is a single-label name for another machine, which is taken at the operator's word: no
 * warning, and no agreement asked of a member (`assistant/access.ts`).
 */
export function remoteModelHost(env: Record<string, string | undefined>): string | null {
	if (!isLocalLlmEnabled(env)) return null;
	const baseUrl = getLocalBaseUrl(env.LLM_BASE_URL ?? DEFAULT_BASE_URL, env);
	if (baseUrl === null) return null;
	const host = new URL(baseUrl).hostname;
	const declared = getHttpPermittedHosts(env).includes(host);
	const onThisMachine =
		DEFAULT_HTTP_PERMITTED_HOSTS.includes(host) ||
		(declared && !host.includes('.') && !host.includes(':'));
	return onThisMachine ? null : host;
}

export function getLocalBaseUrl(value: string, env: NodeJS.ProcessEnv): string | null {
	try {
		const url = new URL(value);
		const allowedHosts = getAllowedHosts(env);
		const isAllowedHost = allowedHosts.includes(url.hostname);
		if (!isAllowedHost) return null;

		const isHttpPermitted = getHttpPermittedHosts(env).includes(url.hostname);
		const hasValidProtocol = isHttpPermitted ? url.protocol === 'http:' : url.protocol === 'https:';
		if (!hasValidProtocol) return null;
		url.pathname = url.pathname.replace(/\/+$/, '');
		url.search = '';
		url.hash = '';
		return url.toString().replace(/\/+$/, '');
	} catch {
		return null;
	}
}
