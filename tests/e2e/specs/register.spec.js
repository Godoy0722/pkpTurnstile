/**
 * R1-R6: registration.
 */
import { test, expect } from '@playwright/test';
import { TEXT, USER_AGENT, testUser, usesTestSecret } from '../helpers/env.js';
import { restoreBaseline } from '../helpers/admin.js';
import { expectCaptchaError, expectLoggedIn, fillLogin, fillRegistration, isLoggedIn, newUserData, registerForm } from '../helpers/forms.js';
import { replaceField, stripField } from '../helpers/network.js';
import { POST_PATHS } from '../helpers/urls.js';

/** Registration succeeded: the success page, or the new user is logged in. */
async function expectRegistered(page) {
	await expect(page.getByText(TEXT.captchaError)).toHaveCount(0);
	const registered = (await page.content()).includes(TEXT.registered) || (await isLoggedIn(page));
	expect(registered, `registered (now at ${page.url()})`).toBe(true);
}

/** No account exists: logging in with the credentials fails with the core login error. */
async function expectNoAccount(browser, user) {
	const context = await browser.newContext({ userAgent: USER_AGENT });
	const page = await context.newPage();
	await fillLogin(page, user);
	await expect(page.getByText(TEXT.loginError).first()).toBeVisible();
	await context.close();
}

test.describe('register', () => {
	test.afterAll(restoreBaseline);

	test('R1 valid registration creates the account', async ({ page }) => {
		await fillRegistration(page, newUserData());
		await expectRegistered(page);
	});

	test('R2 token removed shows captcha error and creates no user', async ({ page, browser }) => {
		const user = newUserData();
		await stripField(page, POST_PATHS.register, 'cf-turnstile-response');
		await fillRegistration(page, user);
		await expectCaptchaError(page);
		await expectNoAccount(browser, user);
	});

	test('R3 password mismatch, then corrected, registers with a new token', async ({ page }) => {
		const user = newUserData();
		await fillRegistration(page, { ...user, password2: `${user.password}-typo` });
		await expect(page.getByText(TEXT.passwordsDoNotMatch).first()).toBeVisible();
		await fillRegistration(page, user, { open: false });
		await expectRegistered(page);
		await expectLoggedIn(page);
	});

	test('R4 forged token shows captcha error and creates no user', async ({ page, browser }) => {
		test.skip(usesTestSecret(), 'test secrets accept any token: real-keys.spec.js RK5');
		const user = newUserData();
		await replaceField(page, POST_PATHS.register, 'cf-turnstile-response', 'forged-token');
		await fillRegistration(page, user);
		await expectCaptchaError(page);
		await expectNoAccount(browser, user);
	});

	test('R5 no token: an already registered email and username are not revealed', async ({ page }) => {
		const existing = testUser();
		const user = { ...newUserData(), email: existing.email, username: existing.username };
		await stripField(page, POST_PATHS.register, 'cf-turnstile-response');
		await fillRegistration(page, user);
		await expectCaptchaError(page);
		await expect(page.getByText(TEXT.emailExists)).toHaveCount(0);
		await expect(page.getByText(TEXT.usernameExists)).toHaveCount(0);
		// What the visitor typed is kept, so a real person only submits again.
		await expect(registerForm(page).locator('[name="email"]')).toHaveValue(existing.email);
	});

	test('R6 with a valid token, the core "already in use" checks still run', async ({ page }) => {
		const existing = testUser();
		await fillRegistration(page, { ...newUserData(), email: existing.email, username: existing.username });
		await expect(page.getByText(TEXT.captchaError)).toHaveCount(0);
		await expect(page.getByText(TEXT.emailExists).first()).toBeVisible();
		await expect(page.getByText(TEXT.usernameExists).first()).toBeVisible();
	});
});
