/**
 * Site administrator helpers. Settings are read and saved through the
 * plugin's own settings form (the same request the modal sends), never by
 * touching the database or config.inc.php.
 */
import fs from 'node:fs';
import { chromium, expect, request as playwrightRequest } from '@playwright/test';
import { ADMIN_STATE, TEXT, USER_AGENT, env } from './env.js';
import { pluginGridUrl, siteUrl } from './urls.js';
import { fillLogin } from './forms.js';
import { untilSettled } from './turnstile.js';

const TOGGLES = ['captchaOnLogin', 'captchaOnRegister', 'captchaOnLostPassword', 'enforceHostname'];

/** Settings every spec starts from: the env keys (Cloudflare's test keys by default), all forms on. */
export function baselineSettings() {
	return {
		siteKey: env.siteKey,
		secretKey: env.secretKey,
		captchaOnLogin: true,
		captchaOnRegister: true,
		captchaOnLostPassword: true,
		enforceHostname: false,
	};
}

/** Log in as site admin in the browser (login is protected, so this needs a token). */
export async function loginAsAdmin(page) {
	await fillLogin(page, { username: env.adminUser, password: env.adminPass }, { url: siteUrl('login') });
}

/** An API client that carries the admin session saved by global setup. */
export async function adminApi() {
	if (!fs.existsSync(ADMIN_STATE)) {
		throw new Error('No admin session; global setup did not run.');
	}
	return playwrightRequest.newContext({ storageState: ADMIN_STATE, baseURL: env.baseUrl, userAgent: USER_AGENT });
}

function inputTag(html, name) {
	const match = html.match(new RegExp(`<input\\b[^>]*\\bname="${name}"[^>]*>`));
	return match ? match[0] : '';
}

function attribute(tag, name) {
	const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
	return match ? match[1].replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : '';
}

/**
 * Load the settings form as the modal does.
 *
 * @return {Promise<{html: string, csrfToken: string, values: object}>}
 */
export async function readSettingsForm(api) {
	const response = await api.get(pluginGridUrl('manage', { verb: 'settings' }));
	expect(response.ok(), `settings form HTTP ${response.status()}`).toBe(true);
	const json = await response.json();
	const html = json.content || '';
	expect(html, 'settings form HTML').toContain('turnstileSettingsForm');
	const values = {
		siteKey: attribute(inputTag(html, 'siteKey'), 'value'),
	};
	for (const toggle of TOGGLES) {
		values[toggle] = /\bchecked\b/.test(inputTag(html, toggle));
	}
	return { html, csrfToken: attribute(inputTag(html, 'csrfToken'), 'value'), values };
}

const PLUGIN_PATH = '/plugins/generic/pkpTurnstile';

/**
 * Run the settings form's key check in a browser, the way the modal does
 * before each save, using the plugin's own script.
 *
 * @return {Promise<{token?: string, error?: string}>}
 */
export async function keyCheckResult(siteKey, origin = env.baseUrl) {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ userAgent: USER_AGENT });
		const page = await context.newPage();
		// Any page of the site: Cloudflare checks the page's hostname.
		await page.goto(`${origin}/index.php/index/${env.urlLocale}`);
		await page.addScriptTag({ url: `${origin}${PLUGIN_PATH}/js/turnstileKeyCheck.js` });
		const result = page.evaluate((siteKey) => new Promise((resolve) => {
			const container = document.createElement('div');
			document.body.appendChild(container);
			window.pkpTurnstileKeyCheck.getToken(window, {
				apiUrl: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
				action: 'admin_settings',
			}, siteKey, resolve, container);
		}), siteKey);
		// An interactive widget waits for a click, as the admin would give it.
		return await untilSettled(page, result);
	} finally {
		await browser.close();
	}
}

/**
 * Save settings. Fields not given keep their current value; an omitted
 * secretKey keeps the saved secret. The key check token is fetched like
 * the modal does, so the server checks the keys the same way.
 *
 * @param {object} partial setting name => value (toggles as booleans)
 * @param {{keyCheckOrigin?: string}} [options] where the browser step of the key check runs (default: the site)
 * @return {Promise<{ok: boolean, html: string}>} ok false when the form rejected the values
 */
export async function savePluginSettings(partial, { keyCheckOrigin } = {}) {
	const api = await adminApi();
	try {
		const { csrfToken, values } = await readSettingsForm(api);
		const merged = { ...values, secretKey: '', ...partial };
		const form = { csrfToken, siteKey: merged.siteKey, secretKey: merged.secretKey };
		if (String(merged.siteKey).trim() !== '') {
			const check = await keyCheckResult(String(merged.siteKey).trim(), keyCheckOrigin);
			form.keyCheckToken = check.token || '';
			form.keyCheckError = check.error || '';
		}
		for (const toggle of TOGGLES) {
			if (merged[toggle]) {
				form[toggle] = '1';
			}
		}
		const response = await api.post(pluginGridUrl('manage', { verb: 'settings', save: '1' }), { form });
		expect(response.ok(), `save HTTP ${response.status()}`).toBe(true);
		const json = await response.json();
		const html = json.content || '';
		return { ok: json.status === true && !html.includes('turnstileSettingsForm'), html };
	} finally {
		await api.dispose();
	}
}

/** Save settings and fail the test if the form rejected them. */
export async function applySettings(partial) {
	const result = await savePluginSettings(partial);
	expect(result.ok, 'settings saved').toBe(true);
}

/** Restore the baseline settings. */
export function restoreBaseline() {
	return applySettings(baselineSettings());
}

/**
 * Enable or disable a plugin through the site plugin grid.
 *
 * @param {boolean} enabled
 * @param {string} [plugin] registry name; this plugin by default
 */
export async function setPluginEnabled(enabled, plugin = 'pkpturnstileplugin') {
	const api = await adminApi();
	try {
		const { csrfToken } = await readSettingsForm(api);
		const response = await api.post(pluginGridUrl(enabled ? 'enable' : 'disable', { plugin }), { form: { csrfToken } });
		expect(response.ok(), `${enabled ? 'enable' : 'disable'} HTTP ${response.status()}`).toBe(true);
		// A CSRF failure still answers HTTP 200, with status false.
		expect((await response.json()).status, `${enabled ? 'enable' : 'disable'} accepted`).toBe(true);
	} finally {
		await api.dispose();
	}
}

/**
 * Whether the reCAPTCHA v3 plugin is enabled: this plugin's settings form
 * then warns about it.
 */
export async function isRecaptchaV3Enabled() {
	const api = await adminApi();
	try {
		return (await readSettingsForm(api)).html.includes(TEXT.recaptchaV3Warning);
	} finally {
		await api.dispose();
	}
}
