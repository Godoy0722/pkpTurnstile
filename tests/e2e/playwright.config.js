/**
 * Playwright configuration for the turnstile end-to-end suite.
 * Settings are global state, so tests run one at a time.
 */
import { defineConfig } from '@playwright/test';
import { USER_AGENT, env } from './helpers/env.js';

export default defineConfig({
	testDir: './specs',
	workers: 1,
	fullyParallel: false,
	retries: 0,
	timeout: 90_000,
	expect: { timeout: 15_000 },
	reporter: [['list'], ['html', { open: 'never' }]],
	globalSetup: './global-setup.js',
	globalTeardown: './global-teardown.js',
	metadata: { app: env.app, baseUrl: env.baseUrl, context: env.contextPath },
	use: {
		baseURL: env.baseUrl,
		locale: 'en-US',
		userAgent: USER_AGENT,
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		// SLOWMO=800 pauses 800 ms between browser actions; use with --headed to watch.
		launchOptions: { slowMo: Number(process.env.SLOWMO) || 0 },
	},
	projects: [
		{ name: 'default', testMatch: /(settings|login|register|lost-password|resilience|panel|site-key|key-check|visibility|conflict)\.spec\.js$/ },
		{ name: 'slow', testMatch: /slow\.spec\.js$/ },
		{ name: 'coreCaptcha', testMatch: /core-captcha\.spec\.js$/ },
		{ name: 'themes', testMatch: /themes\.spec\.js$/ },
		{ name: 'manager', testMatch: /permissions\.spec\.js$/ },
		{ name: 'realKeys', testMatch: /real-keys\.spec\.js$/ },
	],
});
