import { defineConfig } from '@playwright/test';

// Every install is on this machine, out of reach of a proxy that this shell goes through.
for (const name of Object.keys(process.env))
	if (/^https?_proxy$/i.test(name)) delete process.env[name];

/**
 * The documented installs, each started from the published image and opened in three browsers
 * (#2019). Run before a release rather than on a pull request: docs/explanation/release-testing.md.
 */
export default defineConfig({
	testDir: '.',
	// The Compose files name their containers, so two installs cannot run side by side.
	workers: 1,
	// A retry would hide the install that fails one time in two.
	retries: 0,
	timeout: 300_000,
	reporter: process.env.CI ? [['list'], ['github']] : 'list'
});
