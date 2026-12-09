/**
 * URL builders. Path-info URLs work in OJS, OMP and OPS alike.
 */
import { env } from './env.js';


/**
 * A page inside the tested context, e.g. contextUrl('login', 'signIn').
 * 3.5 page URLs carry the locale after the context path and redirect without
 * it (a POST would arrive as a GET). Component (grid) URLs have none.
 */
export function contextUrl(page = '', op = '') {
	return [`${env.baseUrl}/index.php/${env.contextPath}/${env.urlLocale}`, page, op].filter(Boolean).join('/');
}

/** A site-level page (no context), e.g. siteUrl('login'). */
export function siteUrl(page = '', op = '') {
	return [`${env.baseUrl}/index.php/index/${env.urlLocale}`, page, op].filter(Boolean).join('/');
}

/** Site admin plugin grid operation (component router). */
export function pluginGridUrl(op, params = {}) {
	const query = new URLSearchParams({ plugin: 'pkpturnstileplugin', category: 'generic', ...params });
	return `${env.baseUrl}/index.php/index/$$$call$$$/grid/admin/plugins/admin-plugin-grid/${op}?${query}`;
}

/** Paths of the three protected form posts, for page.route() and request matching. */
export const POST_PATHS = {
	login: '/login/signIn',
	register: '/user/register',
	lostPassword: '/login/requestResetPassword',
};

/** An index page of the app's content: issues (OJS), catalog (OMP), preprints (OPS). */
export function contentIndexUrl() {
	const pages = { ojs: ['issue', 'archive'], omp: ['catalog'], ops: ['preprints'] };
	return contextUrl(...(pages[env.app] || pages.ojs));
}
