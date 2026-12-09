/**
 * SL1: a Turnstile token is valid for 300 s. A visitor who stays longer on
 * the page still logs in: the widget refreshes its token by itself.
 */
import { test } from '@playwright/test';
import { testUser } from '../helpers/env.js';
import { expectLoggedIn, fillLogin } from '../helpers/forms.js';
import { contextUrl } from '../helpers/urls.js';

test('SL1 login still works after 310 s on the page', async ({ page }) => {
	test.setTimeout(420_000);
	await page.goto(contextUrl('login'));
	await page.waitForTimeout(310_000);
	await fillLogin(page, testUser(), { open: false });
	await expectLoggedIn(page);
});
