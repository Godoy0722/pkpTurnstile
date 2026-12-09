/**
 * M1: a context manager does not see the site plugin and cannot change it.
 * OJS lists site plugins in a context's plugin list only for site administrators.
 */
import { test, expect } from '@playwright/test';
import { env } from '../helpers/env.js';
import { expectLoggedIn, fillLogin } from '../helpers/forms.js';
import { contextUrl } from '../helpers/urls.js';

test.describe('permissions', () => {
	test.skip(!env.managerUser || !env.managerPass, 'Set MANAGER_USER and MANAGER_PASS (a context manager who is not site admin).');

	test('M1 context manager does not see the plugin and cannot disable it', async ({ page }) => {
		await fillLogin(page, { username: env.managerUser, password: env.managerPass });
		await expectLoggedIn(page);
		await page.goto(`${contextUrl('management', 'settings')}/website`);
		await page.getByRole('tab', { name: 'Plugins' }).click();
		// The list has loaded (another generic plugin is there), but not this one.
		await expect(page.locator('tr', { hasText: 'Generic Plugins' }).first()).toBeVisible();
		await expect(page.locator('tr', { hasText: 'Cloudflare Turnstile' })).toHaveCount(0);
		await expect(page.locator('[id*="pkpturnstileplugin"]')).toHaveCount(0);

		// A disable request sent anyway is refused.
		const csrfToken = await page.evaluate(() => window.pkp?.currentUser?.csrfToken);
		const disable = await page.request.post(
			`${contextUrl()}/$$$call$$$/grid/settings/plugins/settings-plugin-grid/disable?plugin=pkpturnstileplugin&category=generic`,
			{ form: { csrfToken: csrfToken || '' } }
		);
		const accepted = disable.ok() && (await disable.json().catch(() => ({}))).status === true;
		expect(accepted, 'context manager disabled the site plugin').toBe(false);
	});
});
