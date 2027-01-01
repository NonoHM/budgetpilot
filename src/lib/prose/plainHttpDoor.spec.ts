import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

/**
 * NO randomUUID IN THE BROWSER (#2014), LINTED. Each case plants what the rule refuses, at a path that
 * exists because typed Svelte linting reads no other.
 */
const eslint = new ESLint({ cwd: process.cwd() });
const COMPONENT = 'src/lib/components/Modal.svelte';

async function messages(code: string, filePath = COMPONENT): Promise<string[]> {
	const [result] = await eslint.lintText(code, { filePath });
	const fatal = result.messages.find((message) => message.fatal);
	if (fatal) throw new Error(`${filePath} was not linted: ${fatal.message}`);
	return result.messages.map((message) => message.message).filter((text) => text.includes('#2014'));
}

const script = (body: string) => `<script lang="ts">\n\t${body}\n</script>\n`;

describe('browser code makes no id that plain HTTP refuses', () => {
	it.each([
		'const id = crypto.randomUUID();\n\tvoid id;',
		'const id = window.crypto.randomUUID();\n\tvoid id;',
		"const id = crypto['randomUUID']();\n\tvoid id;",
		'const { randomUUID } = crypto;\n\tvoid randomUUID;'
	])('refuses %s in a component', async (body) => {
		expect(await messages(script(body))).toHaveLength(1);
	});

	it.each(['src/lib/copyText.ts', 'src/hooks.client.ts'])('refuses it in %s', async (filePath) => {
		expect(await messages('export const id = crypto.randomUUID();\n', filePath)).toHaveLength(1);
	});

	it('lets a component use what plain HTTP has', async () => {
		const body =
			'const uid = $props.id();\n\tconst key = crypto.getRandomValues(new Uint8Array(16));\n\tvoid [uid, key];';
		expect(await messages(script(body))).toEqual([]);
	});

	it('lets the server use it', async () => {
		const code = 'export const id = crypto.randomUUID();\n';
		expect(await messages(code, 'src/lib/server/auth.ts')).toEqual([]);
	});
}, 60_000);
