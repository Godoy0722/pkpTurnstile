/**
 * X1-X6: failures, toggles and pages that must not load Turnstile. X3 (expired token) needs real keys: real-keys.spec.js.
 */
import { test, expect } from '@playwright/test';
import { TEXT, USER_AGENT, testUser } from '../helpers/env.js';
import { applySettings, restoreBaseline, savePluginSettings, setPluginEnabled } from '../helpers/admin.js';
import {
	expectCaptchaError, expectLoggedIn, fillLogin, fillLostPassword, fillRegistration,
	loginForm, lostPasswordForm, newUserData, registerForm, submitButton,
} from '../helpers/forms.js';
import { blockTurnstile, capturePost, pageErrors, turnstileRequests, stripField } from '../helpers/network.js';
import { contentIndexUrl, contextUrl } from '../helpers/urls.js';
import { FORMS } from '../helpers/public-forms.js';
import { turnstileFrames } from '../helpers/turnstile.js';

test.describe('resilience', () => {
	test.afterEach(restoreBaseline);

	for (const [name, form] of Object.entries(FORMS)) {
		test(`X1 ${name}: Turnstile blocked still submits and shows the captcha error`, async ({ page }) => {
			const errors = pageErrors(page);
			const posts = capturePost(page, form.path);
			await blockTurnstile(page);
			await form.submit(page);
			await expect(page.getByText(TEXT.captchaError).first()).toBeVisible();
			expect(posts.bodies.length, 'first submit sent').toBe(1);

			// Not stuck: the visitor can submit again from the error page.
			await expect(submitButton(form.form(page))).toBeEnabled();
			await form.submit(page, { open: false });
			await expect(page.getByText(TEXT.captchaError).first()).toBeVisible();
			expect(posts.bodies.length, 'second submit sent').toBe(2);
			expect(errors.map(String)).toEqual([]);
		});
	}

	test('X2 a wrong secret is refused when saved; the saved keys keep working', async ({ page }) => {
		const result = await savePluginSettings({ secretKey: 'wrong-secret' });
		expect(result.ok, 'wrong secret saved').toBe(false);
		expect(result.html).toContain(TEXT.keyCheckSecret);
		await fillLogin(page, testUser());
		await expectLoggedIn(page);
	});


	for (const [name, form] of Object.entries(FORMS)) {
		test(`X4 ${name} off: no Turnstile there, the other forms still need a token`, async ({ page }) => {
			await applySettings({ [form.setting]: false });
			const scripts = turnstileRequests(page);
			await stripField(page, form.path, 'cf-turnstile-response');
			await form.submit(page);
			await form.expectSuccess(page);
			expect(scripts, `Turnstile requests on ${name}`).toEqual([]);

			for (const [otherName, other] of Object.entries(FORMS)) {
				if (otherName === name) {
					continue;
				}
				const context = await page.context().browser().newContext({ userAgent: USER_AGENT });
				const otherPage = await context.newPage();
				await stripField(otherPage, other.path, 'cf-turnstile-response');
				await other.submit(otherPage);
				await expect(otherPage.getByText(TEXT.captchaError).first(), otherName).toBeVisible();
				await context.close();
			}
		});
	}

	test('X5 plugin disabled: no Turnstile and login works', async ({ page }) => {
		await setPluginEnabled(false);
		try {
			const scripts = turnstileRequests(page);
			for (const form of Object.values(FORMS)) {
				await page.goto(form.url());
			}
			expect(scripts).toEqual([]);
			await fillLogin(page, testUser());
			await expectLoggedIn(page);
		} finally {
			await setPluginEnabled(true);
		}
	});

	for (const [name, form] of Object.entries(FORMS)) {
		test(`X7 ${name} page shows the widget before the form is used`, async ({ page }) => {
			const scripts = turnstileRequests(page);
			await page.goto(form.url());
			// Turnstile keeps its iframe in a closed shadow root, so look for its frame.
			await expect.poll(() => turnstileFrames(page).length).toBeGreaterThan(0);
			await expect(form.form(page).locator('.pkp_turnstile')).toBeVisible();
			expect(scripts.length).toBeGreaterThan(0);
		});
	}

	test('X6 other pages do not load Turnstile', async ({ page }) => {
		const scripts = turnstileRequests(page);
		await page.goto(contextUrl());
		await page.goto(contentIndexUrl());
		expect(scripts).toEqual([]);
	});
});
