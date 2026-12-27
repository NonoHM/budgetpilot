import { existsSync, readdirSync } from 'node:fs';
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
		expect(JSON.stringify(paths)).not.toContain('additionalProperties');
		expect(Object.keys(paths)).toEqual(Object.keys(API_ROUTES));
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
		const onDisk = readdirSync(directory).map((name) => `/api/v1/${name}`);
		expect(onDisk.sort()).toEqual(Object.keys(API_ROUTES).sort());
		for (const route of onDisk) {
			expect(existsSync(`${directory}/${route.replace('/api/v1/', '')}/+server.ts`)).toBe(true);
		}
	});
});
