import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * The MCP server (#1636) as one file that needs nothing but Node, for a computer without this
 * repository. `scripts/build-mcp.mjs` runs it and packs what a release carries.
 */
const { version } = JSON.parse(
	readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as { version: string };

export default defineConfig({
	define: { __APP_VERSION__: JSON.stringify(version) },
	resolve: { alias: { $lib: fileURLToPath(new URL('./src/lib', import.meta.url)) } },
	publicDir: false,
	ssr: { noExternal: true },
	build: {
		ssr: 'src/mcp/main.ts',
		outDir: 'build-mcp',
		// Not the app's: an assistant's app brings its own Node, whose version it does not say.
		target: 'node20',
		license: { fileName: 'licenses.md' },
		rolldownOptions: { output: { entryFileNames: 'budgetpilot-mcp.mjs', codeSplitting: false } }
	}
});
