/**
 * C1-C3: with a built-in captcha on ([captcha] recaptcha = On and/or
 * altcha = On, set by a person before the run and listed in CORE_CAPTCHAS),
 * the plugin stays inactive, says why, and its settings cannot be saved.
 */
import { test, expect } from '@playwright/test';
import { ADMIN_STATE, TEXT, USER_AGENT, env } from '../helpers/env.js';
import { adminApi, readSettingsForm, savePluginSettings } from '../helpers/admin.js';
import { turnstileRequests } from '../helpers/network.js';
import { contextUrl } from '../helpers/urls.js';
import { openSettingsModal } from '../helpers/panel.js';

test.describe('core captcha', () => {
	test.skip(!env.coreCaptchas.length, 'Turn on [captcha] recaptcha and/or altcha in config.inc.php yourself, then run with CORE_CAPTCHAS=recaptcha,altcha.');

	test('C1 plugin inactive while a core captcha is on', async ({ browser }) => {
		const visitorContext = await browser.newContext({ userAgent: USER_AGENT });
		const visitor = await visitorContext.newPage();
		const scripts = turnstileRequests(visitor);
		for (const url of [contextUrl('login'), contextUrl('user', 'register'), contextUrl('login', 'lostPassword')]) {
			await visitor.goto(url);
		}
		expect(scripts.filter((url) => url.includes('api.js?render='))).toEqual([]);
		await visitorContext.close();

		const adminContext = await browser.newContext({ storageState: ADMIN_STATE, userAgent: USER_AGENT });
		const form = await openSettingsModal(await adminContext.newPage());
		for (const name of env.coreCaptchas) {
			await expect(form.getByText(TEXT.coreCaptchaWarning[name]), name).toBeVisible();
		}
		await adminContext.close();
	});

	test('C2 the settings window explains the requirement and its Save button is disabled', async ({ browser }) => {
		const adminContext = await browser.newContext({ storageState: ADMIN_STATE, userAgent: USER_AGENT });
		const form = await openSettingsModal(await adminContext.newPage());
		await expect(form.getByText(TEXT.coreCaptchaRequirement)).toBeVisible();
		const save = form.locator('button[type="submit"]').first();
		await expect(save).toBeDisabled();
		// Clicking does nothing: the window stays open.
		await save.click({ force: true });
		await expect(form).toBeVisible();
		await adminContext.close();
	});

	test('C3 a save sent anyway is refused and nothing changes', async () => {
		const api = await adminApi();
		const before = (await readSettingsForm(api)).values;
		const result = await savePluginSettings({ captchaOnLostPassword: !before.captchaOnLostPassword });
		expect(result.ok, 'saved').toBe(false);
		expect(result.html).toContain(TEXT.coreCaptchaSaveBlocked);
		expect((await readSettingsForm(api)).values).toEqual(before);
		await api.dispose();
	});
});
