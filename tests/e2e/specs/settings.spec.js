/**
 * S1-S8: the site admin settings form.
 */
import { test, expect } from '@playwright/test';
import { ADMIN_STATE, TEST_KEYS, TEXT, USER_AGENT, env, testUser } from '../helpers/env.js';
import { adminApi, applySettings, readSettingsForm, restoreBaseline, savePluginSettings } from '../helpers/admin.js';
import { expectLoggedIn, fillLogin } from '../helpers/forms.js';
import { contextUrl } from '../helpers/urls.js';
import { openSettingsModal } from '../helpers/panel.js';

test.describe('settings', () => {
	test.use({ storageState: ADMIN_STATE });
	test.afterEach(restoreBaseline);

	test('S1 site admin opens plugin settings', async ({ page }) => {
		const form = await openSettingsModal(page);
		await expect(form.locator('[name="siteKey"]')).toHaveValue(env.siteKey);
		const secret = form.locator('[name="secretKey"]');
		await expect(secret).toHaveAttribute('type', 'password');
		await expect(secret).toHaveValue('');
		await expect(form.locator('[name="scoreThreshold"]')).toHaveCount(0);
		await expect(form.locator('.pkp_turnstile_keyCheck')).toHaveCount(1);
		for (const name of ['captchaOnLogin', 'captchaOnRegister', 'captchaOnLostPassword', 'enforceHostname']) {
			await expect(form.locator(`[name="${name}"]`)).toHaveAttribute('type', 'checkbox');
		}
		await expect(form.getByText(TEXT.secretSaved)).toBeVisible();
	});

	test('S2 saved values are shown when the form is reopened', async ({ page }) => {
		let form = await openSettingsModal(page);
		await form.locator('[name="captchaOnLostPassword"]').uncheck();
		await form.locator('[name="enforceHostname"]').check();
		await form.locator('button[type="submit"]').first().click();
		await expect(form).toBeHidden({ timeout: 15_000 });

		form = await openSettingsModal(page);
		await expect(form.locator('[name="siteKey"]')).toHaveValue(env.siteKey);
		await expect(form.locator('[name="captchaOnLostPassword"]')).not.toBeChecked();
		await expect(form.locator('[name="captchaOnLogin"]')).toBeChecked();
		await expect(form.locator('[name="enforceHostname"]')).toBeChecked();
		await expect(form.locator('[name="secretKey"]')).toHaveValue('');
	});

	test('S3 empty site key is rejected and nothing is saved', async () => {
		// Posted directly: the browser's own "required" check would stop the modal first.
		const result = await savePluginSettings({ siteKey: '', captchaOnLostPassword: false });
		expect(result.ok).toBe(false);
		expect(result.html).toContain(TEXT.siteKeyRequired);

		const api = await adminApi();
		const { values } = await readSettingsForm(api);
		await api.dispose();
		expect(values.siteKey).toBe(env.siteKey);
		expect(values.captchaOnLostPassword).toBe(true);
	});


	test('S5 re-saving with an empty secret keeps the saved secret', async ({ browser }) => {
		await applySettings({ secretKey: '' });
		const context = await browser.newContext({ storageState: undefined, userAgent: USER_AGENT });
		const page = await context.newPage();
		await fillLogin(page, testUser());
		await expectLoggedIn(page);
		await context.close();
	});

	test('S6 the secret key is never sent to the browser', async ({ page, browser }) => {
		const api = await adminApi();
		const { html } = await readSettingsForm(api);
		await api.dispose();
		expect(html).not.toContain(env.secretKey);

		const context = await browser.newContext({ storageState: undefined, userAgent: USER_AGENT });
		const visitor = await context.newPage();
		for (const url of [contextUrl('login'), contextUrl('user', 'register'), contextUrl('login', 'lostPassword')]) {
			await visitor.goto(url);
			expect(await visitor.content(), url).not.toContain(env.secretKey);
		}
		await context.close();
	});

	test('S7 while the core captchas are off: the requirement is explained, no warning, Save enabled', async ({ page }) => {
		test.skip(env.coreCaptchas.length > 0, 'a core captcha is on in this run');
		const form = await openSettingsModal(page);
		await expect(form.getByText(TEXT.coreCaptchaRequirement)).toBeVisible();
		for (const warning of Object.values(TEXT.coreCaptchaWarning)) {
			await expect(form.getByText(warning)).toHaveCount(0);
		}
		await expect(form.locator('button[type="submit"]').first()).toBeEnabled();
	});

	test('S8 saved Cloudflare test keys are flagged in the settings', async ({ page }) => {
		test.skip(env.secretKey !== TEST_KEYS.passSecret, 'the baseline does not use the test keys');
		// Real keys remove the warning: real-keys.spec.js RK1.
		const form = await openSettingsModal(page);
		await expect(form.getByText(TEXT.testKeys)).toBeVisible();
	});
});
