/**
 * RK1-RK5: checks that Cloudflare's test secrets cannot show, because they
 * accept the dummy token every time and the plugin skips the action and
 * hostname checks for them. Needs a real widget with "localhost" in its
 * hostnames (TURNSTILE_REAL_SITE_KEY / TURNSTILE_REAL_SECRET_KEY), mode
 * Non-interactive or Invisible.
 *
 * Cloudflare may refuse a browser driven by Playwright (error 600010, even
 * headed); Cloudflare's advice for automated tests is its test keys. Run
 * this project only where Cloudflare lets the browser through.
 */
import { test, expect } from '@playwright/test';
import { TEST_KEYS, TEXT, env, testUser } from '../helpers/env.js';
import { adminApi, applySettings, readSettingsForm, restoreBaseline } from '../helpers/admin.js';
import { expectCaptchaError, expectLoggedIn, fillLogin, isLoggedIn, loginForm, logout } from '../helpers/forms.js';
import { capturePost, replaceField } from '../helpers/network.js';
import { untilSettled } from '../helpers/turnstile.js';
import { POST_PATHS, contextUrl } from '../helpers/urls.js';

test.describe('real keys', () => {
	test.skip(!env.realSiteKey || !env.realSecretKey, 'TURNSTILE_REAL_SITE_KEY / TURNSTILE_REAL_SECRET_KEY not set');
	test.describe.configure({ timeout: 120_000 });

	test.beforeAll(() => applySettings({ siteKey: env.realSiteKey, secretKey: env.realSecretKey }));
	test.afterAll(restoreBaseline);

	/** Log in, clicking the widget if Cloudflare asks. */
	async function login(page, options) {
		await untilSettled(page, fillLogin(page, testUser(), options));
	}

	test('RK1 real keys: no test-keys warning, and a real token logs in', async ({ page }) => {
		const api = await adminApi();
		expect((await readSettingsForm(api)).html).not.toContain(TEXT.testKeys);
		await api.dispose();
		const posts = capturePost(page, POST_PATHS.login);
		await login(page);
		await expectLoggedIn(page);
		const token = posts.bodies[0].get('cf-turnstile-response') || '';
		expect(token).not.toBe('');
		expect(token).not.toBe(TEST_KEYS.dummyToken);
	});

	test('RK2 replaying a used token shows captcha error', async ({ page }) => {
		const posts = capturePost(page, POST_PATHS.login);
		await login(page);
		await expectLoggedIn(page);
		await logout(page);
		const response = await page.request.post(contextUrl('login', 'signIn'), {
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			data: posts.raw[0],
		});
		expect(await response.text()).toContain(TEXT.captchaError);
		expect(await isLoggedIn(page)).toBe(false);
	});

	test('RK3 a token made for another action is rejected', async ({ page }) => {
		await page.goto(contextUrl('login'));
		// Cloudflare's script loads when the visitor starts using the form.
		await loginForm(page).locator('[name="username"]').focus();
		await page.waitForFunction(() => typeof window.turnstile?.render === 'function');
		const registerToken = await untilSettled(page, page.evaluate(
			(siteKey) => new Promise((resolve, reject) => {
				const container = document.createElement('div');
				document.body.appendChild(container);
				window.turnstile.render(container, { sitekey: siteKey, action: 'register', callback: resolve, 'error-callback': reject });
			}),
			env.realSiteKey
		));
		await replaceField(page, POST_PATHS.login, 'cf-turnstile-response', registerToken);
		await login(page, { open: false });
		await expectCaptchaError(page);
	});

	test('RK4 hostname check passes on a URL with a port', async ({ page }) => {
		await applySettings({ enforceHostname: true });
		try {
			await login(page);
			await expectLoggedIn(page);
		} finally {
			await applySettings({ enforceHostname: false });
		}
	});

	test('RK5 a forged token shows captcha error', async ({ page }) => {
		await replaceField(page, POST_PATHS.login, 'cf-turnstile-response', 'forged-token');
		await login(page);
		await expectCaptchaError(page);
	});
});
