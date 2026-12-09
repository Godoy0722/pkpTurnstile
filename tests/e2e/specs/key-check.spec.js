/**
 * KC1-KC8: the keys are checked with Cloudflare when the settings are saved.
 * Keys that do not work are refused with a message, and nothing is saved,
 * so a mistake cannot lock everyone out of login.
 *
 * Not covered here: the server itself cannot reach Cloudflare (PHPUnit:
 * TurnstileKeyCheckTest::testServerCannotReachCloudflare), and a widget that
 * does not list this site's domain (unit tests: TurnstileKeyCheckTest).
 */
import { TEST_KEYS, TEXT, env, testUser } from '../helpers/env.js';
import { restoreBaseline } from '../helpers/admin.js';
import { expectLoggedIn, fillLogin } from '../helpers/forms.js';
import { blockTurnstile, capturePost } from '../helpers/network.js';
import { untilSettled } from '../helpers/turnstile.js';
import { expect, openSettingsModal, saveSettingsInPanel, submitSettingsModal, test } from '../helpers/panel.js';

/** Changes the last character. */
function typo(value) {
	return value.slice(0, -1) + (value.endsWith('A') ? 'B' : 'A');
}

/** Wait for the modal's message; the check asks Cloudflare, so allow time. */
async function expectRefused(form, text) {
	await expect(form.getByText(text).first()).toBeVisible({ timeout: 30_000 });
	await expect(form, 'modal stays open').toBeVisible();
}

/**
 * The saved settings are still the baseline (the refused save also unticked
 * lost password), and logins still work.
 */
async function expectNothingSaved(adminPage, page) {
	const form = await openSettingsModal(adminPage);
	await expect(form.locator('[name="siteKey"]')).toHaveValue(env.siteKey);
	await expect(form.locator('[name="captchaOnLostPassword"]')).toBeChecked();
	await fillLogin(page, testUser());
	await expectLoggedIn(page);
}

test.describe('key check', () => {
	test.afterEach(restoreBaseline);

	test('KC1 working keys are checked with Cloudflare and saved', async ({ adminPage }) => {
		const posts = capturePost(adminPage, 'manage');
		await saveSettingsInPanel(adminPage, { secretKey: env.secretKey, captchaOnLostPassword: false });
		const save = posts.bodies.find((body) => body.has('siteKey'));
		expect(save.get('keyCheckToken'), 'token from the widget posted with the form').not.toBe('');
		expect(save.get('keyCheckError')).toBe('');
		const form = await openSettingsModal(adminPage);
		await expect(form.locator('[name="captchaOnLostPassword"]')).not.toBeChecked();
	});

	test('KC2 a secret key with a typo is refused', async ({ adminPage, page }) => {
		const form = await submitSettingsModal(adminPage, { secretKey: typo(env.secretKey), captchaOnLostPassword: false });
		await expectRefused(form, TEXT.keyCheckSecret);
		await expectNothingSaved(adminPage, page);
	});

	test('KC3 a secret key Cloudflare always rejects is refused', async ({ adminPage, page }) => {
		test.skip(env.siteKey !== TEST_KEYS.passSiteKey, 'needs the test site key');
		const form = await submitSettingsModal(adminPage, { secretKey: TEST_KEYS.failSecret, captchaOnLostPassword: false });
		await expectRefused(form, TEXT.keyCheckSecret);
		await expectNothingSaved(adminPage, page);
	});

	for (const [name, siteKey] of [['made-up', () => 'not-a-real-turnstile-site-key'], ['typo', () => typo(env.siteKey)]]) {
		test(`KC5 a ${name} site key is refused`, async ({ adminPage, page }) => {
			const form = await submitSettingsModal(adminPage, { siteKey: siteKey(), captchaOnLostPassword: false });
			await expectRefused(form, TEXT.keyCheckSiteKey);
			await expectNothingSaved(adminPage, page);
		});
	}

	test('KC6 when the browser cannot reach Cloudflare, nothing is saved', async ({ adminPage, page }) => {
		await blockTurnstile(adminPage);
		const form = await submitSettingsModal(adminPage, { captchaOnLostPassword: false });
		await expectRefused(form, TEXT.keyCheckBrowser);
		await adminPage.unrouteAll({ behavior: 'ignoreErrors' });
		await expectNothingSaved(adminPage, page);
	});

	test('KC7 after a refused key, the corrected key saves from the same open modal', async ({ adminPage }) => {
		// The modal stays open, so the second check runs on the same page with another site key.
		const form = await submitSettingsModal(adminPage, { siteKey: 'not-a-real-turnstile-site-key' });
		await expectRefused(form, TEXT.keyCheckSiteKey);
		await form.locator('[name="siteKey"]').fill(env.siteKey);
		await form.locator('[name="captchaOnLostPassword"]').uncheck();
		await form.locator('button[type="submit"]').first().click();
		await expect(form, 'saved').toBeHidden({ timeout: 30_000 });
		await expect((await openSettingsModal(adminPage)).locator('[name="captchaOnLostPassword"]')).not.toBeChecked();
	});

	test('KC9 a challenge in the modal waits for the admin, then saves', async ({ adminPage }) => {
		test.skip(env.secretKey !== TEST_KEYS.passSecret, 'needs the test secret');
		const form = await submitSettingsModal(adminPage, { siteKey: TEST_KEYS.interactiveSiteKey });
		// Longer than the 15 s give-up timeout: the shown challenge holds the save.
		await adminPage.waitForTimeout(17_000);
		await expect(form, 'still open while the challenge waits').toBeVisible();
		await untilSettled(adminPage, expect(form, 'saved').toBeHidden({ timeout: 60_000 }));
		await expect((await openSettingsModal(adminPage)).locator('[name="siteKey"]')).toHaveValue(TEST_KEYS.interactiveSiteKey);
	});
});
