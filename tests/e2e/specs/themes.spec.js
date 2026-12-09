/**
 * T1: theme templates may override the forms (other ids, other markup).
 * The widget must show up in each form, and the forms must still work.
 * Each theme is activated for the context through the REST API, the same
 * call the Appearance settings page makes, and restored afterwards.
 */
import { test, expect } from '@playwright/test';
import { TEXT, USER_AGENT, env, testUser } from '../helpers/env.js';
import { adminApi } from '../helpers/admin.js';
import { expectLoggedIn, fillLogin, fillLostPassword, fillRegistration, newUserData } from '../helpers/forms.js';
import { FORMS } from '../helpers/public-forms.js';
import { contextUrl } from '../helpers/urls.js';

async function contextApi() {
	const api = await adminApi();
	const page = await api.get(contextUrl('management', 'settings', 'website'));
	const csrf = (await page.text()).match(/"csrfToken":"([^"]+)"/)?.[1];
	expect(csrf, 'CSRF token on the website settings page').toBeTruthy();
	const contexts = await (await api.get(`${env.baseUrl}/index.php/${env.contextPath}/api/v1/contexts?isEnabled=true&count=100`)).json();
	const context = contexts.items.find((item) => item.urlPath === env.contextPath);
	expect(context, `context ${env.contextPath}`).toBeTruthy();
	const url = `${env.baseUrl}/index.php/${env.contextPath}/api/v1/contexts/${context.id}`;
	/** @return {Promise<boolean>} false when the theme is not enabled for the context */
	const setTheme = async (themePluginPath) => {
		const response = await api.put(url, { headers: { 'X-Csrf-Token': csrf }, data: { themePluginPath } });
		if (response.status() === 400 && (await response.text()).includes('themePluginPath')) {
			return false;
		}
		expect(response.ok(), `set theme ${themePluginPath}: HTTP ${response.status()}`).toBe(true);
		return true;
	};
	const current = (await (await api.get(url)).json()).themePluginPath;
	return { api, setTheme, current };
}

/** The widget appears in the form once it is used, with room for its checkbox. */
async function expectWidgetShown(page, theme) {
	for (const [name, form] of Object.entries(FORMS)) {
		await page.goto(form.url());
		await form.form(page).locator('input:visible').first().focus({ timeout: 15_000 });
		const widget = form.form(page).locator('.pkp_turnstile');
		await expect(widget, `${theme} ${name}: widget container`).toBeVisible({ timeout: 15_000 });
		await expect.poll(async () => (await widget.boundingBox())?.height || 0, { message: `${theme} ${name}: widget drawn`, timeout: 15_000 }).toBeGreaterThanOrEqual(60);
		await test.info().attach(`${theme}-${name}.png`, { body: await form.form(page).screenshot(), contentType: 'image/png' });
	}
}

test.describe('themes', () => {
	test.skip(!env.themes.length, 'Set THEMES to a comma-separated list of theme plugin names.');

	test('T1 login, registration and lost password work in every theme', async ({ browser }) => {
		test.setTimeout(120_000 * env.themes.length);
		const { api, setTheme, current } = await contextApi();
		const tested = [];
		try {
			for (const theme of env.themes) {
				await test.step(theme, async () => {
					// The test never enables theme plugins; enable them for the context yourself to include them.
					if (!(await setTheme(theme))) {
						test.info().annotations.push({ type: 'skipped theme', description: `${theme} is not enabled for ${env.contextPath}` });
						return;
					}
					tested.push(theme);
					const context = await browser.newContext({ userAgent: USER_AGENT });
					const page = await context.newPage();
					await expectWidgetShown(page, theme);
					await fillLogin(page, testUser());
					await expectLoggedIn(page);
					await context.clearCookies();
					await fillRegistration(page, newUserData());
					await expect(page.getByText(TEXT.captchaError)).toHaveCount(0);
					await context.clearCookies();
					await fillLostPassword(page, testUser().email);
					await expect(page.getByText(TEXT.lostPasswordSent).first()).toBeVisible();
					await context.close();
				});
			}
			expect(tested.length, 'at least one theme from THEMES is enabled for the context').toBeGreaterThan(0);
		} finally {
			await setTheme(current);
			await api.dispose();
		}
	});
});

