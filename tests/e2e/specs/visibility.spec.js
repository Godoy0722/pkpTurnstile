/**
 * V1-V2: the plugin is listed only in the plugin list a site admin can open.
 * Each test runs on its kind of site, so run the suite on both kinds.
 */
import { siteUrl } from '../helpers/urls.js';
import { ROW, contextCount, expect, openAdministrationPlugins, openContextPlugins, test } from '../helpers/panel.js';

test.describe('plugin list visibility', () => {
	test('V1 multi-context site: listed in Administration, not in the context', async ({ adminPage }) => {
		test.skip((await contextCount(adminPage)) === 1, 'Single-context site: see V2.');

		await openAdministrationPlugins(adminPage);
		await expect(adminPage.locator(ROW)).toBeVisible({ timeout: 15_000 });

		await openContextPlugins(adminPage);
		await expect(adminPage.locator(ROW)).toHaveCount(0);
	});

	test('V2 single-context site: listed in the context, Administration has no Plugins tab', async ({ adminPage }) => {
		test.skip((await contextCount(adminPage)) !== 1, 'Multi-context site: see V1.');

		await adminPage.goto(siteUrl('admin'));
		await adminPage.getByRole('link', { name: 'Site Settings' }).first().click();
		await expect(adminPage.getByRole('tab').first()).toBeVisible();
		await expect(adminPage.getByRole('tab', { name: 'Plugins' })).toHaveCount(0);

		await openContextPlugins(adminPage);
		await expect(adminPage.locator(ROW)).toBeVisible({ timeout: 15_000 });
	});
});
