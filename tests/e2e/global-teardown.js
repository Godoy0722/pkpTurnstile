/**
 * Runs once after the suite: puts the baseline settings back, and turns
 * the reCAPTCHA v3 plugin on again when global setup turned it off.
 * This plugin is left enabled (inactive while reCAPTCHA v3 is on).
 */
import fs from 'node:fs';
import { ADMIN_STATE, RECAPTCHA_V3_STATE, env } from './helpers/env.js';
import { restoreBaseline, setPluginEnabled } from './helpers/admin.js';

export default async function globalTeardown() {
	// While a core captcha is on, the settings cannot be saved; the run did not change them.
	if (fs.existsSync(ADMIN_STATE) && !env.coreCaptchas.length) {
		await restoreBaseline();
	}
	if (fs.existsSync(RECAPTCHA_V3_STATE) && JSON.parse(fs.readFileSync(RECAPTCHA_V3_STATE, 'utf8')).wasEnabled) {
		await setPluginEnabled(true, 'recaptchav3plugin');
		fs.rmSync(RECAPTCHA_V3_STATE);
	}
}
