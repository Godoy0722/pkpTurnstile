/**
 * Fill and submit the protected forms. Fields are found by their name
 * attribute and forms by their action URL, so theme overrides still match.
 */
import { expect } from '@playwright/test';
import { TEXT } from './env.js';
import { contextUrl, POST_PATHS } from './urls.js';

/**
 * The visible form posting to path. Core renders the login form again with
 * action="" after a failed sign-in (the browser posts it to the current
 * URL, login/signIn), so an empty action holding the expected field counts too.
 * Hidden copies (theme login modals) are skipped.
 */
function visibleForm(page, path, field) {
	return page
		.locator(`form[action*="${path}"], form[action=""], form:not([action])`)
		.filter({ has: page.locator(`[name="${field}"]`), visible: true })
		.first();
}

/** @param {import('@playwright/test').Page} page */
export function loginForm(page) {
	return visibleForm(page, POST_PATHS.login, 'password');
}

/** @param {import('@playwright/test').Page} page */
export function registerForm(page) {
	return visibleForm(page, POST_PATHS.register, 'password2');
}

/** @param {import('@playwright/test').Page} page */
export function lostPasswordForm(page) {
	return visibleForm(page, POST_PATHS.lostPassword, 'email');
}

export function submitButton(form) {
	return form.locator('button[type="submit"], input[type="submit"]').first();
}

/**
 * Tick a checkbox that a theme may cover with a custom-styled control.
 * Falls back to setting it directly when clicking does not change it.
 */
async function tick(box) {
	if (await box.isChecked()) {
		return;
	}
	await box.click({ force: true }).catch(() => {});
	if (!(await box.isChecked())) {
		await box.evaluate((el) => {
			el.checked = true;
			el.dispatchEvent(new Event('change', { bubbles: true }));
		});
	}
}

/**
 * Click the submit button and wait until the resulting page (after any
 * redirect) has loaded. The form posts asynchronously, after the token
 * arrives, so this waits for the next navigation rather than the click.
 */
export async function submitAndWait(page, form) {
	// Once Turnstile runs, let the widget finish, as a visitor would: with test
	// keys it grows a "For testing only" strip on success, which can move the
	// button while it is being clicked. Without Turnstile, submit at once.
	if (await page.evaluate(() => typeof window.turnstile?.render === 'function').catch(() => false)) {
		await form.locator('[name="cf-turnstile-response"]').evaluate(
			(field) => new Promise((resolve) => {
				const startedAt = Date.now();
				(function poll() {
					return field.value || Date.now() - startedAt > 10_000 ? resolve() : setTimeout(poll, 100);
				})();
			})
		).catch(() => {});
	}
	// Some themes move the layout while the page scrolls: click once the button holds still.
	const button = submitButton(form);
	await button.scrollIntoViewIfNeeded();
	let lastY = null;
	await expect.poll(async () => {
		const y = (await button.boundingBox())?.y;
		const still = y === lastY;
		lastY = y;
		return still;
	}, { intervals: [200], timeout: 5_000 }).toBe(true).catch(() => {});
	const navigation = page.waitForNavigation({ waitUntil: 'load', timeout: 30_000 });
	await button.click();
	await navigation;
}

/**
 * Open the login page (unless already there), fill it and submit.
 * Resolves after the response page has loaded.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{username: string, password: string}} user
 * @param {{url?: string, open?: boolean}} [options]
 */
export async function fillLogin(page, user, { url = contextUrl('login'), open = true } = {}) {
	if (open) {
		await page.goto(url);
	}
	const form = loginForm(page);
	await form.locator('[name="username"]').fill(user.username);
	await form.locator('[name="password"]').fill(user.password);
	await submitAndWait(page, form);
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {object} data registration data from newUserData()
 * @param {{url?: string, open?: boolean}} [options]
 */
export async function fillRegistration(page, data, { url = contextUrl('user', 'register'), open = true } = {}) {
	if (open) {
		await page.goto(url);
	}
	const form = registerForm(page);
	await form.locator('[name="givenName"]').fill(data.givenName);
	await form.locator('[name="familyName"]').fill(data.familyName);
	await form.locator('[name="affiliation"]').fill(data.affiliation);
	await form.locator('[name="country"]').selectOption(data.country);
	await form.locator('[name="email"]').fill(data.email);
	await form.locator('[name="username"]').fill(data.username);
	await form.locator('[name="password"]').fill(data.password);
	await form.locator('[name="password2"]').fill(data.password2 ?? data.password);
	// Optional checkboxes: privacy consent, and a reader role at site level.
	for (const selector of ['[name="privacyConsent"]', '[name^="privacyConsent["]']) {
		const boxes = form.locator(selector);
		for (let i = 0; i < (await boxes.count()); i++) {
			await tick(boxes.nth(i));
		}
	}
	const readerBoxes = form.locator('input[type="checkbox"][name^="readerGroup"]');
	if (await readerBoxes.count()) {
		await tick(readerBoxes.first());
	}
	await submitAndWait(page, form);
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} email
 * @param {{url?: string, open?: boolean}} [options]
 */
export async function fillLostPassword(page, email, { url = contextUrl('login', 'lostPassword'), open = true } = {}) {
	if (open) {
		await page.goto(url);
	}
	const form = lostPasswordForm(page);
	await form.locator('[name="email"]').fill(email);
	await submitAndWait(page, form);
}

/** Unique registration data for one test run. */
export function newUserData(prefix = 'ts') {
	const id = `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
	return {
		givenName: 'Turnstile',
		familyName: `Tester ${id}`,
		affiliation: 'E2E tests',
		country: 'BR',
		email: `${id}@example.test`,
		username: id,
		password: `Pw-${id}-9x`,
	};
}

/** True when the browser session belongs to a logged-in user (profile page opens without a redirect). */
export async function isLoggedIn(page) {
	const response = await page.request.get(contextUrl('user', 'profile'), { maxRedirects: 0 });
	return response.status() === 200;
}

/** Assert the user ended up logged in. */
export async function expectLoggedIn(page) {
	await expect(page.getByText(TEXT.captchaError)).toHaveCount(0);
	expect(await isLoggedIn(page), 'logged in').toBe(true);
}

/** Assert the page shows the captcha error and nobody is logged in. */
export async function expectCaptchaError(page) {
	await expect(page.getByText(TEXT.captchaError).first()).toBeVisible();
	expect(await isLoggedIn(page), 'logged in').toBe(false);
}

/** Sign the current user out. */
export async function logout(page) {
	await page.goto(contextUrl('login', 'signOut'));
}
