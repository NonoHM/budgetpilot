import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio';
import { createApi } from './api';
import { createServer } from './server';
import { readSettings } from './settings';

/**
 * The local MCP server (#1636), started by an assistant's app on its member's computer. It speaks on
 * standard output, so everything else goes to standard error, and never what a message held.
 */
const MAX_MESSAGE_BYTES = 1_000_000;

try {
	const api = createApi(readSettings(process.env), fetch);
	const rights = await api.rights();
	serveStdio(() => createServer(api, rights), {
		transport: new StdioServerTransport(process.stdin, process.stdout, {
			maxBufferSize: MAX_MESSAGE_BYTES
		}),
		onerror: ({ name }) => process.stderr.write(`BudgetPilot: ${name}\n`)
	});
} catch (caught) {
	process.stderr.write(`BudgetPilot: ${(caught as Error).message}\n`);
	process.exitCode = 1;
}
