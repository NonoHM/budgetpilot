import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import { describe, expect, it } from 'vitest';
import { API_ROUTES } from './contract';
import { renderOpenApi } from './openapi';

const FILE = '../../../../docs/reference/openapi.json';

describe('docs/reference/openapi.json', () => {
	// Run with `-u` to rewrite it. A change to a released field that is not an addition is `/api/v2`.
	it('is the rendering of the contract', async () => {
		const filepath = fileURLToPath(new URL(FILE, import.meta.url));
		const options = await prettier.resolveConfig(filepath);
		const rendered = await prettier.format(JSON.stringify(renderOpenApi()), {
			...options,
			filepath
		});
		await expect(rendered).toMatchFileSnapshot(FILE);
	});

	it('promises no closed list of fields in an answer, and names what each route needs', () => {
		const { paths } = renderOpenApi();
		const operations = Object.values(paths).flatMap((path) => Object.values(path));
		for (const { responses, requestBody } of operations) {
			expect(JSON.stringify(responses)).not.toContain('additionalProperties');
			// The other way for what is sent: a field not named is refused, and the document says so.
			if (requestBody && 'application/json' in requestBody.content)
				expect(JSON.stringify(requestBody)).toContain('"additionalProperties":false');
		}
		// A file is sent as it is, so it is the one body with no field to close.
		expect(
			operations
				.filter(({ requestBody }) => requestBody && !('application/json' in requestBody.content))
				.map(({ operationId }) => operationId)
		).toEqual(['postTransactionsReceipts']);
		expect(Object.keys(paths)).toEqual(
			Object.keys(API_ROUTES).map((route) => route.replace('[id]', '{id}'))
		);
		const ids = operations.map(({ operationId }) => operationId);
		expect(new Set(ids).size).toBe(ids.length);
		expect(paths['/api/v1/transactions'].get.parameters.map(({ name }) => name)).toEqual([
			'from',
			'to',
			'accountId',
			'limit',
			'cursor'
		]);
	});
});

describe('the contract and the routes on disk', () => {
	const directory = fileURLToPath(new URL('../../../routes/api/v1', import.meta.url));

	it('name the same routes, each with a handler', () => {
		const onDisk = readdirSync(directory, { recursive: true, encoding: 'utf8' })
			.filter((path) => path.endsWith('/+server.ts'))
			.map((path) => `/api/v1/${path.replace('/+server.ts', '')}`);
		expect(onDisk.sort()).toEqual(Object.keys(API_ROUTES).sort());
	});
});
