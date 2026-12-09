/**
 * The Turnstile widget in a page: Cloudflare renders it in a frame from
 * challenges.cloudflare.com.
 */

/** The widget's frames in the page. */
export function turnstileFrames(page) {
	return page.frames().filter((frame) => frame.url().includes('challenges.cloudflare.com'));
}

/**
 * Click the widget's checkbox, as a visitor does when Cloudflare asks
 * (Managed mode, or the test site key that forces a challenge).
 *
 * @return {Promise<boolean>} whether a checkbox was clicked
 */
export async function clickChallenge(page) {
	for (const frame of turnstileFrames(page)) {
		// The checkbox sits in a closed shadow root that locators cannot
		// reach, so click where it is drawn: left side, top row of the widget.
		const element = await frame.frameElement().catch(() => null);
		await element?.scrollIntoViewIfNeeded().catch(() => {});
		const box = element && (await element.boundingBox().catch(() => null));
		if (box && box.width > 0 && box.height > 0) {
			await page.mouse.click(box.x + 24, box.y + Math.min(32, box.height / 2));
			return true;
		}
	}
	return false;
}

/**
 * Wait for promise while clicking any challenge the widget shows.
 *
 * @template T
 * @param {import('@playwright/test').Page} page
 * @param {Promise<T>} promise
 * @return {Promise<T>}
 */
export async function untilSettled(page, promise) {
	let settled = false;
	const result = promise.finally(() => {
		settled = true;
	});
	while (!settled) {
		await Promise.race([result.catch(() => {}), page.waitForTimeout(1000)]);
		if (!settled) {
			await clickChallenge(page);
		}
	}
	return result;
}
