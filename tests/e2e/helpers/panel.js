/**
 * Drive the plugin through the real admin panel, the way a site
 * administrator does: the plugin list, the plugin's enable checkbox and its
 * Settings modal.
 *
 * Specs that use these helpers get an `adminPage` fixture: a browser
 * window logged in as site admin, separate from the visitor `page`.
 */
import { test as base, expect } from '@playwright/test';
import { ADMIN_STATE, USER_AGENT, env } from './env.js';
import { contextUrl, siteUrl } from './urls.js';

/** The plugin's row in a plugin list; another generic plugin's row with its registry name. */
export const rowOf = (plugin) => `tr[id$="-category-generic-row-${plugin}"]`;
export const ROW = rowOf('pkpturnstileplugin');
const TOGGLES = ['captchaOnLogin', 'captchaOnRegister', 'captchaOnLostPassword', 'enforceHostname'];
const TEXT_FIELDS = ['siteKey', 'secretKey'];

export const test = base.extend({
	adminPage: async ({ browser }, use) => {
		const context = await browser.newContext({ storageState: ADMIN_STATE, userAgent: USER_AGENT, locale: 'en-US' });
		await use(await context.newPage());
		await context.close();
	},
});
export { expect };

/** Number of contexts on the site, disabled ones included, as core counts them. */
export async function contextCount(page) {
	const response = await page.request.get(`${env.baseUrl}/index.php/index/api/v1/contexts?count=1`);
	expect(response.ok(), `contexts API HTTP ${response.status()}`).toBe(true);
	return (await response.json()).itemsMax;
}

/** Open Administration → Site Settings → Plugins. */
export async function openAdministrationPlugins(page) {
	// Start from a blank page: a hash-only change would not reload an open admin page.
	await page.goto('about:blank');
	await page.goto(siteUrl('admin'));
	await page.getByRole('link', { name: 'Site Settings' }).first().click();
	await page.getByRole('tab', { name: 'Plugins' }).click();
}

/** Open the tested context's Website → Plugins. */
export async function openContextPlugins(page) {
	await page.goto('about:blank');
	await page.goto(`${contextUrl('management', 'settings')}/website`);
	await page.getByRole('tab', { name: 'Plugins' }).click();
	await expect(page.locator('tr', { hasText: 'Generic Plugins' }).first()).toBeVisible({ timeout: 15_000 });
}

/**
 * Open the plugin list that shows this plugin and return its row. Core hides
 * the Administration Plugins tab on a single-context site.
 */
export async function openPluginRow(page, plugin = 'pkpturnstileplugin') {
	if ((await contextCount(page)) === 1) {
		await openContextPlugins(page);
	} else {
		await openAdministrationPlugins(page);
	}
	const row = page.locator(rowOf(plugin));
	await expect(row).toBeVisible({ timeout: 15_000 });
	return row;
}

/**
 * Turn the plugin on or off with its checkbox in the plugin list.
 * Turning it off asks for confirmation, as in the real panel.
 */
export async function setPluginEnabledInPanel(page, enabled, plugin = 'pkpturnstileplugin') {
	const row = await openPluginRow(page, plugin);
	const checkbox = row.locator(`input[id^="select-cell-${plugin}-enabled"]`);
	if ((await checkbox.isChecked()) === enabled) {
		return;
	}
	await checkbox.click();
	if (!enabled) {
		// 3.5 asks in a dialog; its confirm button has no stable class.
		await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
	}
	await expect(page.locator(rowOf(plugin)).locator(`input[id^="select-cell-${plugin}-enabled"]`)).toBeChecked({ checked: enabled, timeout: 15_000 });
}

/** Open the plugin's Settings modal from its row; returns the form. */
export async function openSettingsModal(page) {
	const row = await openPluginRow(page);
	await row.locator('a.show_extras').click();
	await page.locator('[id*="-category-generic-row-pkpturnstileplugin-settings-button"]').click();
	const form = page.locator('form#turnstileSettingsForm');
	await expect(form).toBeVisible({ timeout: 15_000 });
	return form;
}

/**
 * Fill the given fields in the Settings modal and press Save.
 * Fields not given keep what the modal shows.
 *
 * @param {object} values setting name => value (toggles as booleans)
 * @return {Promise<import('@playwright/test').Locator>} the form, still open if the save was rejected
 */
export async function submitSettingsModal(page, values) {
	const form = await openSettingsModal(page);
	for (const [name, value] of Object.entries(values)) {
		const field = form.locator(`[name="${name}"]`);
		if (TOGGLES.includes(name)) {
			await field.setChecked(Boolean(value));
		} else if (TEXT_FIELDS.includes(name)) {
			await field.fill(String(value));
		} else {
			throw new Error(`Unknown setting ${name}`);
		}
	}
	await form.locator('button[type="submit"]').first().click();
	return form;
}

/** Save settings through the modal and wait until it closes (saved). */
export async function saveSettingsInPanel(page, values) {
	const form = await submitSettingsModal(page, values);
	await expect(form, 'settings modal closes after a successful save').toBeHidden({ timeout: 15_000 });
}
