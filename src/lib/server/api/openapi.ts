import { z } from 'zod';
import {
	API_METHODS,
	API_ROUTES,
	operationOf,
	scopesOf,
	type ApiMethod,
	type ApiOperation,
	type ApiRouteId
} from './contract';

/**
 * The OpenAPI 3.1 description of the API, rendered from its contract (#1523) and committed as
 * `docs/reference/openapi.json`: `openapi.spec.ts` fails when the two differ, and `-u` rewrites it.
 */

// `input`: what `z.object` accepts, so the document does not promise that no field will be added.
const schemaOf = (schema: z.ZodType) => {
	const { $schema: _, ...rest } = z.toJSONSchema(schema, {
		io: 'input',
		// `format: date` says it; the pattern that checks leap years is nothing a reader needs.
		override: ({ jsonSchema }) => {
			if (jsonSchema.format) delete jsonSchema.pattern;
		}
	});
	return rest;
};

const refusal = (description: string) => ({
	description,
	content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } }
});

function parameters(query: z.ZodObject) {
	const { properties = {}, required = [] } = schemaOf(query);
	return Object.entries(properties).map(([name, property]) => {
		const { description, ...schema } = property as Record<string, unknown>;
		return { name, in: 'query', required: required.includes(name), description, schema };
	});
}

const camel = (text: string) => text.replace(/-(\w)/g, (_, next: string) => next.toUpperCase());

/** The part that tells a write from another one under the same first segment. */
const TOLD_APART = ['apply', 'schedules'];

/** `netWorthHistory` to read, then `postTransactions` and `postRulesApply` to write. */
function operationId(method: ApiMethod, path: string): string {
	const segments = path.replace('/api/v1/', '').split('/');
	return camel(
		method === 'GET'
			? segments.filter((segment) => !segment.startsWith('[')).join('-')
			: [
					method.toLowerCase(),
					segments[0],
					...segments.filter((each) => TOLD_APART.includes(each))
				].join('-')
	);
}

const IDEMPOTENCY_KEY = {
	name: 'Idempotency-Key',
	in: 'header',
	required: true,
	description:
		'New for each thing to add, the same when sending it again: it is then added once. 1 to 255 characters, with no space, quote or backslash.',
	schema: { type: 'string', maxLength: 255 }
};

const operation = (
	path: string,
	method: ApiMethod,
	{ scope, also, summary, query, body, status = 200, response, file }: ApiOperation
) => ({
	operationId: operationId(method, path),
	summary,
	security: [{ accessToken: scopesOf({ scope, also }) }],
	parameters: [
		...(path.includes('[id]')
			? [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }]
			: []),
		...parameters(query),
		...(method === 'POST' ? [IDEMPOTENCY_KEY] : [])
	],
	...(body && {
		requestBody: { required: true, content: { 'application/json': { schema: schemaOf(body) } } }
	}),
	responses: {
		[status]: {
			description: status === 201 ? 'Created, now or by the first request with this key.' : 'OK',
			content: file
				? Object.fromEntries(file.map((type) => [type, {}]))
				: { 'application/json': { schema: schemaOf(response!) } }
		},
		400: refusal(
			body
				? 'The body is not JSON, or a field is missing, unknown or has a value it does not take.'
				: 'A parameter is unknown, given twice, or has a value it does not take.'
		),
		401: refusal('No access token, or one that is unknown, expired or revoked.'),
		403: refusal(
			`The access token was created without \`${scopesOf({ scope, also }).join('` or `')}\`.`
		),
		...('accountId' in query.shape ? { 404: refusal('No such account.') } : {}),
		...(path.includes('[id]')
			? {
					404: refusal(
						file ? 'No such receipt, or its file is not on the server.' : 'Nothing has this id.'
					)
				}
			: {}),
		...(body && {
			409: refusal(
				method === 'POST' && status === 200
					? 'The rules changed meanwhile, or there is too much to match.'
					: method === 'POST'
						? 'What this key added was deleted since, another one has this name, or there are too many.'
						: 'It does not take this change, another one has this name, or there are too many.'
			),
			411: { description: 'No `Content-Length`. In plain text.' },
			413: { description: 'More than 16 KiB. In plain text.' },
			415: refusal('The body is not sent as `application/json`.')
		}),
		...(method === 'POST' && { 422: refusal('This key was sent before with another body.') }),
		429: {
			...refusal(
				body
					? 'Too many requests this minute or at once, or too many changes in 24 hours.'
					: 'Too many requests this minute, or at once.'
			),
			headers: {
				'Retry-After': { description: 'Seconds to wait.', schema: { type: 'integer' } }
			}
		},
		500: refusal('The server could not answer. Its log says why.')
	}
});

const operations = (path: ApiRouteId) =>
	Object.fromEntries(
		API_METHODS.flatMap((method) => {
			const found = operationOf(path, method);
			return found ? [[method.toLowerCase(), operation(path, method, found)]] : [];
		})
	);

export function renderOpenApi() {
	return {
		openapi: '3.1.1',
		info: {
			title: 'BudgetPilot',
			version: '1',
			description:
				'Read and change a BudgetPilot account. Ignore a field you do not know: one can be added at any time.'
		},
		servers: [
			{
				url: '{origin}',
				variables: {
					origin: { default: 'http://localhost:3000', description: 'The address of the instance.' }
				}
			}
		],
		paths: Object.fromEntries(
			(Object.keys(API_ROUTES) as ApiRouteId[]).map((path) => [
				path.replace(/\[(\w+)\]/g, '{$1}'),
				operations(path)
			])
		),
		components: {
			securitySchemes: {
				accessToken: {
					type: 'http',
					scheme: 'bearer',
					description: 'An access token, created in Settings > API access.'
				}
			},
			schemas: {
				Problem: {
					type: 'object',
					description: 'RFC 9457.',
					properties: {
						type: { type: 'string' },
						title: { type: 'string' },
						status: { type: 'integer' },
						detail: { type: 'string', description: 'What to change, in English.' }
					},
					required: ['type', 'title', 'status', 'detail']
				}
			}
		}
	};
}
