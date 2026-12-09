/**
 * K1: the browser gets a site key Cloudflare refuses (the saved widget was
 * deleted or changed in the Cloudflare dashboard after it was saved), or a
 * widget that never gives a token. Cloudflare gives no token, so every protected form must still submit (no endless wait) and be
 * rejected with the captcha error. Saving such a key in the settings form
 * is refused: see key-check.spec.js.
 */
import { test, expect } from '@playwright/test';
import { TEST_KEYS, TEXT, env } from '../helpers/env.js';
import { isLoggedIn } from '../helpers/forms.js';
import { useSiteKeyInBrowser } from '../helpers/network.js';
import { FORMS } from '../helpers/public-forms.js';

/** Typo in the last character of the saved key. */
function typoKey(key) {
	return key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A');
}

const WRONG_KEYS = {
	'made-up key': () => 'not-a-real-turnstile-site-key',
	'saved key with a typo': () => typoKey(env.siteKey),
	'widget that always fails': () => TEST_KEYS.failSiteKey,
};

/** Upper bound for a submit: the script waits at most 15 s for a token. */
const SUBMIT_LIMIT_MS = 30_000;

test.describe('site key', () => {
	for (const [keyName, wrongKey] of Object.entries(WRONG_KEYS)) {
		for (const [name, form] of Object.entries(FORMS)) {
			test(`K1 ${keyName}: ${name} submits and shows the captcha error`, async ({ page }) => {
				await useSiteKeyInBrowser(page, env.siteKey, wrongKey());
				const started = Date.now();
				await form.submit(page);
				await expect(page.getByText(TEXT.captchaError).first()).toBeVisible({ timeout: SUBMIT_LIMIT_MS });
				expect(Date.now() - started, 'submit finished in time').toBeLessThan(SUBMIT_LIMIT_MS);
				expect(await isLoggedIn(page), 'logged in').toBe(false);
				await expect(page.getByText(TEXT.lostPasswordSent)).toHaveCount(0);
			});
		}
	}
});
