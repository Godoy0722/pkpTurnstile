/**
 * L1-L11: login. L5 (replay) and L9 (another action) need real keys: real-keys.spec.js.
 */
import { test, expect } from '@playwright/test';
import { TEST_KEYS, TEXT, env, testUser, usesTestSecret } from '../helpers/env.js';
import { applySettings, restoreBaseline } from '../helpers/admin.js';
import { expectCaptchaError, expectLoggedIn, fillLogin, isLoggedIn, loginForm, logout, submitButton } from '../helpers/forms.js';
import { capturePost, replaceField, stripField, turnstileRequests } from '../helpers/network.js';
import { untilSettled } from '../helpers/turnstile.js';
import { POST_PATHS, contextUrl, siteUrl } from '../helpers/urls.js';

test.describe('login', () => {
	test.afterAll(restoreBaseline);

	test('L1 valid credentials log in with a token', async ({ page }) => {
		const scripts = turnstileRequests(page);
		const posts = capturePost(page, POST_PATHS.login);
		await fillLogin(page, testUser());
		await expectLoggedIn(page);
		expect(posts.bodies).toHaveLength(1);
		const token = posts.bodies[0].get('cf-turnstile-response') || '';
		expect(token).not.toBe('');
		if (env.siteKey === TEST_KEYS.passSiteKey) {
			expect(token).toBe(TEST_KEYS.dummyToken);
		}
		expect(scripts.filter((url) => url.includes('/turnstile/v0/api.js?render=explicit'))).toHaveLength(1);
	});

	test('L2 token removed from POST shows captcha error, then a normal retry works', async ({ page }) => {
		const stop = await stripField(page, POST_PATHS.login, 'cf-turnstile-response');
		await fillLogin(page, testUser());
		await expectCaptchaError(page);
		await expect(loginForm(page).locator('[name="username"]')).toHaveValue(testUser().username);
		await stop();
		await fillLogin(page, testUser(), { open: false });
		await expectLoggedIn(page);
	});

	test('L3 empty token shows captcha error', async ({ page }) => {
		await replaceField(page, POST_PATHS.login, 'cf-turnstile-response', '');
		await fillLogin(page, testUser());
		await expectCaptchaError(page);
	});

	test('L4 forged token shows captcha error', async ({ page }) => {
		test.skip(usesTestSecret(), 'test secrets accept any token: real-keys.spec.js RK5');
		await replaceField(page, POST_PATHS.login, 'cf-turnstile-response', 'forged-token');
		await fillLogin(page, testUser());
		await expectCaptchaError(page);
	});



	test('L7 valid token with a wrong password shows the core login error', async ({ page }) => {
		await fillLogin(page, { ...testUser(), password: 'wrong-password' });
		await expect(page.getByText(TEXT.loginError).first()).toBeVisible();
		await expect(page.getByText(TEXT.captchaError)).toHaveCount(0);
	});

	test('L8 double click sends a single login POST', async ({ page }) => {
		const posts = capturePost(page, POST_PATHS.login);
		await page.goto(contextUrl('login'));
		const form = loginForm(page);
		await form.locator('[name="username"]').fill(testUser().username);
		await form.locator('[name="password"]').fill(testUser().password);
		const navigation = page.waitForNavigation({ waitUntil: 'load' });
		await submitButton(form).dblclick();
		await navigation;
		await expectLoggedIn(page);
		expect(posts.bodies).toHaveLength(1);
	});


	test('L10 site-level login behaves the same', async ({ page }) => {
		const url = siteUrl('login');
		const stop = await stripField(page, POST_PATHS.login, 'cf-turnstile-response');
		await fillLogin(page, testUser(), { url });
		await expectCaptchaError(page);
		await stop();
		await fillLogin(page, testUser(), { url });
		await expectLoggedIn(page);
	});

	test('L11 interactive challenge: the submit waits for the visitor, then posts once', async ({ page }) => {
		test.skip(env.secretKey !== TEST_KEYS.passSecret, 'needs the test secret');
		await applySettings({ siteKey: TEST_KEYS.interactiveSiteKey });
		try {
			const posts = capturePost(page, POST_PATHS.login);
			await page.goto(contextUrl('login'));
			const form = loginForm(page);
			await form.locator('[name="username"]').fill(testUser().username);
			await form.locator('[name="password"]').fill(testUser().password);
			const navigation = page.waitForNavigation({ waitUntil: 'load', timeout: 60_000 });
			await submitButton(form).click();
			// Longer than the 15 s give-up timeout: the challenge holds the form.
			await page.waitForTimeout(17_000);
			expect(posts.bodies, 'nothing posted before the challenge is solved').toHaveLength(0);
			await untilSettled(page, navigation);
			await expectLoggedIn(page);
			expect(posts.bodies).toHaveLength(1);
		} finally {
			await restoreBaseline();
		}
	});
});
