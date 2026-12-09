/**
 * C4: the reCAPTCHA v3 plugin enabled next to this one. This plugin stays
 * inactive, its settings say why and cannot be saved, and the forms load
 * no Turnstile. Global setup turned reCAPTCHA v3 off; it is off again
 * after this test.
 */
import { TEXT } from '../helpers/env.js';
import { setPluginEnabled } from '../helpers/admin.js';
import { loginForm } from '../helpers/forms.js';
import { turnstileRequests } from '../helpers/network.js';
import { FORMS } from '../helpers/public-forms.js';
import { expect, openPluginRow, openSettingsModal, rowOf, setPluginEnabledInPanel, test } from '../helpers/panel.js';

test.describe('conflict', () => {
	test('C4 reCAPTCHA v3 enabled: warning, Save disabled, no Turnstile on login', async ({ page, adminPage }) => {
		await openPluginRow(adminPage).catch(() => {});
		test.skip((await adminPage.locator(rowOf('recaptchav3plugin')).count()) === 0, 'the reCAPTCHA v3 plugin is not installed');
		try {
			await setPluginEnabledInPanel(adminPage, true, 'recaptchav3plugin');
			const form = await openSettingsModal(adminPage);
			await expect(form.getByText(TEXT.recaptchaV3Warning)).toBeVisible();
			await expect(form.locator('button[type="submit"]').first()).toBeDisabled();

			// The login form itself is reCAPTCHA v3's now; only check that Turnstile stays out.
			const scripts = turnstileRequests(page);
			await page.goto(FORMS.login.url());
			await loginForm(page).locator('[name="username"]').focus();
			await page.waitForTimeout(2000);
			await expect(page.locator('.pkp_turnstile')).toHaveCount(0);
			expect(scripts, 'Turnstile requests while reCAPTCHA v3 is on').toEqual([]);
		} finally {
			await setPluginEnabled(false, 'recaptchav3plugin');
		}
	});
});
