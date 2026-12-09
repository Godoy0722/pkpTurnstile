/**
 * F1-F3: lost password.
 */
import { test, expect } from '@playwright/test';
import { TEXT, testUser } from '../helpers/env.js';
import { restoreBaseline } from '../helpers/admin.js';
import { fillLostPassword } from '../helpers/forms.js';
import { stripField } from '../helpers/network.js';
import { POST_PATHS } from '../helpers/urls.js';

test.describe('lost password', () => {
	test.afterAll(restoreBaseline);

	test('F1 known email shows the confirmation', async ({ page }) => {
		await fillLostPassword(page, testUser().email);
		await expect(page.getByText(TEXT.lostPasswordSent).first()).toBeVisible();
	});

	test('F2 token removed shows captcha error and no confirmation', async ({ page }) => {
		await stripField(page, POST_PATHS.lostPassword, 'cf-turnstile-response');
		await fillLostPassword(page, testUser().email);
		await expect(page.getByText(TEXT.captchaError).first()).toBeVisible();
		await expect(page.getByText(TEXT.lostPasswordSent)).toHaveCount(0);
		await expect(page.locator(`form[action*="${POST_PATHS.lostPassword}"] [name="email"]`)).toBeVisible();
	});

	test('F3 unknown email shows the same confirmation', async ({ page }) => {
		await fillLostPassword(page, `nobody-${Date.now()}@example.test`);
		await expect(page.getByText(TEXT.lostPasswordSent).first()).toBeVisible();
	});
});
