/**
 * Runs once before the suite: logs in the site admin, enables the plugin,
 * saves the baseline settings and registers the test user.
 */
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { ADMIN_STATE, RECAPTCHA_V3_STATE, STATE_DIR, USER_AGENT, TEXT, USER_STATE, env, requireEnv } from './helpers/env.js';
import { isRecaptchaV3Enabled, loginAsAdmin, restoreBaseline, setPluginEnabled } from './helpers/admin.js';
import { fillRegistration, isLoggedIn, newUserData } from './helpers/forms.js';

export default async function globalSetup() {
	requireEnv();
	fs.mkdirSync(STATE_DIR, { recursive: true });

	const browser = await chromium.launch();
	try {
		// Reuse the admin session of an earlier run while it is valid: logging in
		// again is not always possible (with a core captcha on, login shows its widget).
		const saved = fs.existsSync(ADMIN_STATE) ? ADMIN_STATE : undefined;
		let adminContext = await browser.newContext({ locale: 'en-US', userAgent: USER_AGENT, storageState: saved });
		let adminPage = await adminContext.newPage();
		if (!saved || !(await isLoggedIn(adminPage))) {
			await adminContext.close();
			adminContext = await browser.newContext({ locale: 'en-US', userAgent: USER_AGENT });
			adminPage = await adminContext.newPage();
			await loginAsAdmin(adminPage);
		}
		if (!(await isLoggedIn(adminPage))) {
			throw new Error(`Admin login failed for "${env.adminUser}" at ${adminPage.url()}`);
		}
		await adminContext.storageState({ path: ADMIN_STATE });

		await setPluginEnabled(true);
		// This plugin stays inactive while reCAPTCHA v3 is enabled. Turn it off
		// for the run; teardown turns it on again.
		if (await isRecaptchaV3Enabled()) {
			fs.writeFileSync(RECAPTCHA_V3_STATE, JSON.stringify({ wasEnabled: true }));
			await setPluginEnabled(false, 'recaptchav3plugin');
		}
		// While a core captcha is on, the settings cannot be saved (C2-C3 check that).
		if (!env.coreCaptchas.length) {
			await restoreBaseline();
		}

		// With a core captcha on, registration needs its widget, so no test user.
		if (!env.coreCaptchas.length) {
			const userContext = await browser.newContext({ locale: 'en-US', userAgent: USER_AGENT });
			const userPage = await userContext.newPage();
			const user = newUserData('rc3user');
			await fillRegistration(userPage, user);
			const body = await userPage.content();
			if (!body.includes(TEXT.registered) && !(await isLoggedIn(userPage))) {
				throw new Error(`Registering the test user failed at ${userPage.url()}`);
			}
			fs.writeFileSync(USER_STATE, JSON.stringify({ username: user.username, password: user.password, email: user.email }, null, 2));
			await userContext.close();
		}
		await adminContext.close();
	} finally {
		await browser.close();
	}
}
