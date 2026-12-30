#!/usr/bin/env node
/**
 * Builds what a release carries of the MCP server (#1636), into `build-mcp/`:
 *
 * - `budgetpilot-mcp.mjs`, the server in one file, for an assistant that starts a command;
 * - `budgetpilot-mcp.mcpb`, the same file with a manifest, which Claude Desktop installs when opened.
 *
 * Usage: `npm run build:mcp`. Same inputs, same bytes: nothing in either file reads the clock.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { build } from 'vite';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const out = new URL('../build-mcp/', import.meta.url);

await build({ configFile: 'vite.mcp.config.ts' });

// The licenses travel inside the file, which is often the only one kept.
const licenses = readFileSync(new URL('licenses.md', out), 'utf8');
if (licenses.includes('*/')) throw new Error('A license holds */, which would end its comment.');
const code = readFileSync(new URL('budgetpilot-mcp.mjs', out), 'utf8');
const server = Buffer.from(`${code}\n/*\n${licenses}\n*/\n`);
writeFileSync(new URL('budgetpilot-mcp.mjs', out), server);

// A bundle can build and not start. With no settings, one that starts names the first it misses.
const { stderr } = spawnSync(
	process.execPath,
	[fileURLToPath(new URL('budgetpilot-mcp.mjs', out))],
	{ env: {}, encoding: 'utf8', timeout: 30_000 }
);
if (!stderr.includes('BUDGETPILOT_URL')) {
	throw new Error(`The built server does not start: ${stderr}`);
}

const { version, license } = JSON.parse(read('package.json'));
const manifest = {
	manifest_version: '0.3',
	name: 'budgetpilot',
	display_name: 'BudgetPilot',
	version,
	description: 'Ask about your accounts, and change them if your access token allows it.',
	author: { name: 'BudgetPilot contributors', url: 'https://github.com/NonoHM/budgetpilot' },
	homepage: 'https://github.com/NonoHM/budgetpilot',
	icon: 'icon.png',
	...(license && { license }),
	server: {
		type: 'node',
		entry_point: 'server/budgetpilot-mcp.mjs',
		mcp_config: {
			command: 'node',
			args: ['${__dirname}/server/budgetpilot-mcp.mjs'],
			env: {
				BUDGETPILOT_URL: '${user_config.url}',
				BUDGETPILOT_TOKEN: '${user_config.token}',
				BUDGETPILOT_ALLOW_HTTP: '${user_config.allow_http}'
			}
		}
	},
	// The list depends on the token, so none is written here.
	tools_generated: true,
	user_config: {
		url: {
			type: 'string',
			title: 'Address of BudgetPilot',
			description: 'Such as https://budget.example.com',
			required: true
		},
		token: {
			type: 'string',
			title: 'Access token',
			description: 'From Settings, API access. It decides what the assistant can do.',
			sensitive: true,
			required: true
		},
		allow_http: {
			type: 'boolean',
			title: 'Allow an address in http',
			description: 'Only on a network you trust: the token then travels in clear.',
			default: false,
			required: false
		}
	},
	compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: '>=20.15.0' } }
};

const files = {
	'manifest.json': Buffer.from(`${JSON.stringify(manifest, null, '\t')}\n`),
	'icon.png': read('static/brand/icon-512.png'),
	LICENSE: read('LICENSE'),
	'server/budgetpilot-mcp.mjs': server
};
// A zip cannot hold a date before 1980.
const mtime = new Date(1980, 0, 1);
writeFileSync(new URL('budgetpilot-mcp.mcpb', out), zipSync(files, { mtime, level: 9 }));
