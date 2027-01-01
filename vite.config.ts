import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import { playwright } from '@vitest/browser-playwright';
import { sveltekit } from '@sveltejs/kit/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import kitConfig from './kit.config.js';
import { keepKitOutDirPrivate } from './src/lib/server/env/privateKitDir';
import { DEV_SERVER_FS_DENY } from './src/lib/server/env/devServerDeny';
import { assertMessageCatalogue } from './scripts/assert-message-catalogue.mjs';

// `vite dev` loads .env into $env/dynamic/private but NEVER into process.env, so every
// module reading process.env directly (areSecureCookiesEnabled, isLocalLlmEnabled's
// default argument, PASSWORD_HASH_COST, SESSION_TTL_DAYS, ...) silently saw an empty
// value in local dev while Docker — where the same variables arrive as real process
// env — behaved as documented. Copying the loaded values across closes that gap in one
// place instead of converting every call site, and keeps `npm run dev` honest about the
// .env sitting next to it.
//
// Deliberately narrow: `mode === 'development'` only, so this never touches `npm run
// preview` (mode "production", the server the e2e suite boots against its own throwaway
// database — it must keep getting exactly the env Playwright hands it, never the
// developer's real .env) and never runs under vitest (mode "test"). Existing process env
// always wins, so an explicit `FOO=bar npm run dev` still overrides the file.
function loadDotEnvIntoProcessEnv(mode: string) {
	if (mode !== 'development') return;
	for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), ''))) {
		process.env[key] ??= value;
	}
}

/**
 * The app displays its own version, so it has to carry one. Read here and injected as a constant
 * rather than read at runtime: the production image ships `build/` with no guarantee of a
 * `package.json` beside the server bundle, so a runtime read would work in dev and return nothing
 * in the one environment where "which version am I running" is actually asked.
 *
 * `package.json` is what release-please bumps, so this cannot drift from the published tag.
 */
const APP_VERSION = (
	JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
		version: string;
	}
).version;

export default defineConfig(({ command, mode }) => {
	loadDotEnvIntoProcessEnv(mode);
	// Before any plugin runs: kit writes declared secrets under its output directory (#1336).
	keepKitOutDirPrivate(fileURLToPath(new URL('./.svelte-kit', import.meta.url)));

	return {
		define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
		// The dev server served SvelteKit's generated env file, secrets included, to any local request.
		server: { fs: { deny: DEV_SERVER_FS_DENY } },
		plugins: [
			tailwindcss(),
			sveltekit(kitConfig),
			paraglideVitePlugin({
				project: './project.inlang',
				outdir: './src/lib/paraglide',
				strategy: ['cookie', 'preferredLanguage', 'baseLocale'],
				// Paraglide 3's build default, virtual-modules, writes no messages/_index.js, so the check
				// below read an empty catalogue and failed every build. The build keeps the CLI's layout;
				// dev and vitest keep locale-modules, one module per locale instead of one per message.
				outputStructure: command === 'build' ? 'message-modules' : 'locale-modules'
			}),
			// paraglide writes an empty catalogue and still succeeds when its plugin fails to load;
			// the build would then serve 500 on every route (#1401). buildEnd runs after its compile.
			{
				name: 'assert-message-catalogue',
				apply: 'build',
				buildEnd() {
					assertMessageCatalogue(fileURLToPath(new URL('.', import.meta.url)));
				}
			}
		],
		test: {
			expect: { requireAssertions: true },
			projects: [
				{
					extends: './vite.config.ts',
					// Loaded only when a font is picked, so Vite finds it halfway through a run and
					// reloads the page under the spec, which fails (#1722).
					optimizeDeps: { include: ['fontkit'] },
					test: {
						name: 'client',
						browser: {
							enabled: true,
							// Away from UTC, where a day read from the wrong clock shows (#2025). Behind it, a
							// UTC midnight read in the local zone is the day before; ahead of it, a UTC noon
							// can be the day after, which the daily run looks for (time-zones.yml).
							provider: playwright({
								contextOptions: {
									timezoneId: process.env.COMPONENT_TEST_TIME_ZONE ?? 'America/Los_Angeles'
								}
							}),
							instances: [{ browser: 'chromium', headless: true }],
							// Explicit because Vitest's default differs between CI and a laptop (#691).
							// `headless` above is per instance, so the top-level `browser.headless` falls
							// back to `isCI`, and `browser.ui` then defaults to `!isCI`. Off CI, Vitest
							// injects its UI into the page Playwright drives and scales the test iframe
							// into a pane beside a splitter that overlaps the iframe's left edge. A
							// userEvent click on an element against the frame's left edge then lands on
							// that splitter, in the parent page, and the component never sees it:
							// seven tests in six specs failed locally and passed on CI for that reason
							// alone. With the UI off both sides run the iframe unscaled at 0,0.
							ui: false,
							locators: { exact: false }
						},
						include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
						exclude: ['src/lib/server/**'],
						// Component specs assert French copy. Paraglide resolves its display language via
						// 'cookie' > 'preferredLanguage' > 'baseLocale' (see src/lib/paraglide/runtime.js),
						// and the headless Chromium spun up by @vitest/browser-playwright has no
						// PARAGLIDE_LOCALE cookie, so it falls through to 'preferredLanguage' — the
						// browser's own default language. That happens to be French on a dev machine but is
						// en-US on GitHub's runners, so every test asserting French text (buttons,
						// aria-labels, menu items) failed there while passing locally. vitest.client.setup.ts
						// pins the cookie to 'fr' instead. Note the specs assert French even though the base
						// locale is now 'en': the cookie is what decides, and that is the point — the pin is
						// what makes these specs independent of both the runner's language and the fallback
						// chain. Same root cause the e2e suite hit and fixed the same way — see
						// e2e/fixtures.ts's comment.
						setupFiles: ['./vitest.client.setup.ts']
					}
				},

				{
					extends: './vite.config.ts',
					test: {
						name: 'server',
						environment: 'node',
						include: ['src/**/*.{test,spec}.{js,ts}'],
						exclude: ['src/**/*.svelte.{test,spec}.{js,ts}'],
						// Pins the locale these specs render in — see the file for why it has to be
						// explicit now that 'en' is the base locale.
						setupFiles: ['./vitest.server.setup.ts']
					}
				}
			]
		}
	};
});
