/**
 * @file plugins/generic/pkpTurnstile/tests/js/turnstile.test.mjs
 *
 * Copyright (c) 2026 Simon Fraser University
 * Copyright (c) 2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * Unit tests for js/turnstile.js.
 * Run with: node --test 'plugins/generic/pkpTurnstile/tests/js/*.test.mjs'
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeUrl, findProtectedAction, bindForm, insertContainer, isRetryableError, init } = require('../../js/turnstile.js');

const BASE = 'https://j.test/index.php/liv';
const FORMS = [
	{ action: 'login', url: `${BASE}/login/signIn` },
	{ action: 'register', url: `${BASE}/user/register` },
	{ action: 'lost_password', url: `${BASE}/login/requestResetPassword` },
];
const API_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const CONFIG = { siteKey: 'site-key', forms: FORMS, apiUrl: API_URL };

/** Wait for real timers. */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fakeInput(attrs = {}) {
	return { type: 'text', name: '', value: '', ...attrs };
}

/** A node that can hold children (form, wrapper div). */
function fakeParent(extra = {}) {
	return {
		children: [],
		appendChild(node) {
			this.children.push(node);
			node.parentNode = this;
			return node;
		},
		insertBefore(node, ref) {
			const i = this.children.indexOf(ref);
			this.children.splice(i < 0 ? this.children.length : i, 0, node);
			node.parentNode = this;
			return node;
		},
		...extra,
	};
}

/**
 * A form with just the DOM members the script uses. submitButton is
 * returned for the submit-control selector, and is a child of the form.
 */
function fakeForm(action, { withButton = true } = {}) {
	const listeners = {};
	const form = fakeParent({
		attrs: { action },
		getAttribute(name) {
			return this.attrs[name] ?? null;
		},
		addEventListener(type, fn) {
			(listeners[type] ||= []).push(fn);
		},
		querySelector(selector) {
			if (selector.includes('[type=submit]')) {
				return this.submitButton || null;
			}
			return null;
		},
		fire(type) {
			(listeners[type] || []).forEach((fn) => fn({ type }));
		},
		/** Dispatch a submit event; returns the event so tests can check preventDefault. */
		fireSubmit() {
			const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
			(listeners.submit || []).forEach((fn) => fn(event));
			return event;
		},
	});
	form.appendChild(fakeInput({ name: 'username' }));
	if (withButton) {
		form.submitButton = form.appendChild({ tagName: 'BUTTON', type: 'submit' });
	}
	return form;
}

/** A document whose native HTMLFormElement.prototype.submit is a spy. */
function fakeDoc(forms = []) {
	const submitted = [];
	const listeners = {};
	const doc = {
		forms,
		baseURI: `${BASE}/login`,
		readyState: 'loading',
		submitted,
		scripts: [],
		createElement: (tag) => (tag === 'script' ? { tagName: 'SCRIPT' } : { tagName: tag.toUpperCase(), className: '', style: {} }),
		head: {
			appendChild(node) {
				doc.scripts.push(node);
				return node;
			},
		},
		addEventListener(type, fn) {
			(listeners[type] ||= []).push(fn);
		},
		fire(type) {
			(listeners[type] || []).forEach((fn) => fn());
		},
		defaultView: {
			listeners: {},
			addEventListener(type, fn) {
				(this.listeners[type] ||= []).push(fn);
			},
			fire(type, event = {}) {
				(this.listeners[type] || []).forEach((fn) => fn({ type, ...event }));
			},
			HTMLFormElement: {
				prototype: {
					submit() {
						submitted.push(this);
					},
				},
			},
		},
	};
	return doc;
}

/** A turnstile API stand-in. The widget's token is `response`. */
function fakeTurnstile({ response = '', expired = false } = {}) {
	const t = {
		renders: [],
		resets: [],
		response,
		expired,
		render(container, options) {
			t.renders.push({ container, options });
			return 'w1';
		},
		getResponse() {
			return t.response;
		},
		isExpired() {
			return t.expired;
		},
		reset(id) {
			t.resets.push(id);
		},
		remove() {},
		/** What Cloudflare does when a token is ready. */
		solve(token = 'tok') {
			t.response = token;
			t.expired = false;
			t.renders[0].options.callback(token);
		},
		options() {
			return t.renders[0].options;
		},
	};
	return t;
}

/** Bind a login form to a fake turnstile that is already loaded. */
function setup({ turnstile = fakeTurnstile(), options = {} } = {}) {
	const form = fakeForm(`${BASE}/login/signIn`);
	const doc = fakeDoc([form]);
	const calls = { loadApi: 0 };
	bindForm(form, 'login', CONFIG, () => turnstile, doc, { loadApi: () => calls.loadApi++, ...options });
	return { form, doc, turnstile, calls };
}

test('normalizeUrl ignores protocol', () => {
	assert.equal(normalizeUrl('http://j.test/index.php/a/login/signIn'), normalizeUrl('https://j.test/index.php/a/login/signIn'));
});

test('normalizeUrl unescapes &amp; and drops trailing slash and fragment', () => {
	assert.equal(
		normalizeUrl('https://j.test/index.php?page=login&amp;op=signIn/#x'),
		normalizeUrl('https://j.test/index.php?page=login&op=signIn')
	);
});

test('normalizeUrl lowercases the host only', () => {
	assert.equal(normalizeUrl('https://J.TEST/Index.php/Liv'), normalizeUrl('https://j.test/Index.php/Liv'));
	assert.notEqual(normalizeUrl('https://j.test/index.php/liv'), normalizeUrl('https://j.test/index.php/LIV'));
});

test('findProtectedAction matches by action URL regardless of form id', () => {
	assert.equal(findProtectedAction(`${BASE}/login/signIn`, FORMS), 'login');
	assert.equal(findProtectedAction(`http://j.test/index.php/liv/user/register/`, FORMS), 'register');
});

for (const [app, param] of [['OJS', 'journal'], ['OMP', 'press'], ['OPS', 'server']]) {
	test(`findProtectedAction matches path-info-disabled URLs (${app})`, () => {
		const url = `https://j.test/index.php?${param}=c&page=login&op=signIn`;
		const forms = [{ action: 'login', url: url.replace(/&/g, '&amp;') }];
		assert.equal(findProtectedAction(url, forms), 'login');
	});
}

test('findProtectedAction returns null for unrelated forms', () => {
	assert.equal(findProtectedAction(`${BASE}/search/search`, FORMS), null);
	assert.equal(findProtectedAction('', FORMS), null);
});

test('findProtectedAction does not prefix-match', () => {
	assert.equal(findProtectedAction(`${BASE}/login/signInAsUser`, FORMS), null);
});


test('nothing loads or renders before the form is used', () => {
	const { turnstile, calls } = setup();
	assert.equal(calls.loadApi, 0);
	assert.equal(turnstile.renders.length, 0);
});

test('first focus loads api once and renders one widget for that form', () => {
	const { form, turnstile, calls } = setup();
	form.fire('focusin');
	form.fire('focusin');
	assert.equal(calls.loadApi, 1);
	assert.equal(turnstile.renders.length, 1);
	assert.equal(turnstile.options().sitekey, 'site-key');
	assert.equal(turnstile.options().action, 'login');
	for (const name of ['callback', 'error-callback', 'before-interactive-callback']) {
		assert.equal(typeof turnstile.options()[name], 'function', name);
	}
});

test('renders once the api appears after focus', async () => {
	let turnstile;
	const form = fakeForm(`${BASE}/login/signIn`);
	bindForm(form, 'login', CONFIG, () => turnstile, fakeDoc([form]), { pollMs: 5 });
	form.fire('focusin');
	turnstile = fakeTurnstile();
	await sleep(30);
	assert.equal(turnstile.renders.length, 1);
});

test('container is inserted before the first submit control', () => {
	const form = fakeForm(`${BASE}/login/signIn`);
	const container = insertContainer(form, fakeDoc());
	assert.equal(container.className, 'pkp_turnstile');
	assert.equal(form.children.indexOf(container), form.children.indexOf(form.submitButton) - 1);
});

test('container is inserted before a submit control nested in a wrapper', () => {
	const form = fakeForm(`${BASE}/login/signIn`, { withButton: false });
	const wrapper = form.appendChild(fakeParent());
	form.submitButton = wrapper.appendChild({ tagName: 'BUTTON', type: 'submit' });
	const container = insertContainer(form, fakeDoc());
	assert.deepEqual(wrapper.children, [container, form.submitButton]);
});

test('container keeps the widget\'s height from the start, so the submit button does not move', () => {
	const container = insertContainer(fakeForm(`${BASE}/login/signIn`), fakeDoc());
	assert.equal(container.style.minHeight, '65px');
});

test('container is added on first use, before Cloudflare\'s script has loaded', () => {
	const form = fakeForm(`${BASE}/login/signIn`);
	bindForm(form, 'login', CONFIG, () => undefined, fakeDoc([form]), { pollMs: 5 });
	form.fire('focusin');
	assert.equal(form.children.filter((child) => child.className === 'pkp_turnstile').length, 1);
});

test('a widget that cannot run gives its space back', () => {
	const { form, turnstile } = setup();
	form.fire('focusin');
	turnstile.options()['error-callback']('110100');
	assert.equal(turnstile.renders[0].container.style.minHeight, '');
});

test('container is appended to a form without a submit control', () => {
	const form = fakeForm(`${BASE}/login/signIn`, { withButton: false });
	const container = insertContainer(form, fakeDoc());
	assert.equal(form.children.at(-1), container);
});

test('submit with a fresh token is not prevented', () => {
	const { form, doc, turnstile } = setup();
	form.fire('focusin');
	turnstile.solve('tok');
	const event = form.fireSubmit();
	assert.equal(event.defaultPrevented, false);
	assert.deepEqual(doc.submitted, [], 'the browser submits, not the script');
});

test('submit before token waits for callback, then submits once', () => {
	const { form, doc, turnstile } = setup();
	const event = form.fireSubmit();
	assert.equal(event.defaultPrevented, true);
	assert.equal(turnstile.renders.length, 1, 'submit renders the widget too');
	assert.deepEqual(doc.submitted, []);
	turnstile.solve('tok');
	assert.deepEqual(doc.submitted, [form]);
	turnstile.options().callback('tok2');
	assert.deepEqual(doc.submitted, [form]);
});

test('expired token is not used; submit waits for the refreshed one', () => {
	const { form, doc, turnstile } = setup();
	form.fire('focusin');
	turnstile.solve('old');
	turnstile.expired = true;
	assert.equal(form.fireSubmit().defaultPrevented, true);
	assert.deepEqual(doc.submitted, []);
	turnstile.solve('new');
	assert.deepEqual(doc.submitted, [form]);
});

test('non-retryable error while waiting submits without token', () => {
	const { form, doc, turnstile } = setup();
	form.fireSubmit();
	turnstile.options()['error-callback']('110100');
	assert.deepEqual(doc.submitted, [form]);
});

test('non-retryable error before submit makes the submit go at once', () => {
	const { form, doc, turnstile } = setup();
	form.fire('focusin');
	turnstile.options()['error-callback']('110200');
	form.fireSubmit();
	assert.deepEqual(doc.submitted, [form]);
});

test('retryable error while waiting keeps waiting', () => {
	const { form, doc, turnstile } = setup();
	form.fireSubmit();
	turnstile.options()['error-callback']('600010');
	assert.deepEqual(doc.submitted, []);
	turnstile.solve('tok');
	assert.deepEqual(doc.submitted, [form]);
});

test('timeout without token or challenge submits without token', async () => {
	const { form, doc } = setup({ options: { timeoutMs: 20 } });
	form.fireSubmit();
	assert.deepEqual(doc.submitted, []);
	await sleep(50);
	assert.deepEqual(doc.submitted, [form]);
});

test('a token after the timeout does not submit again', async () => {
	const { form, doc, turnstile } = setup({ options: { timeoutMs: 20 } });
	form.fireSubmit();
	await sleep(50);
	turnstile.solve('late');
	assert.deepEqual(doc.submitted, [form]);
});

test('interactive challenge cancels the give-up timeout', async () => {
	const { form, doc, turnstile } = setup({ options: { timeoutMs: 20 } });
	form.fireSubmit();
	turnstile.options()['before-interactive-callback']();
	await sleep(200);
	assert.deepEqual(doc.submitted, []);
	turnstile.solve('tok');
	assert.deepEqual(doc.submitted, [form]);
});

test('an interactive challenge shown before submit means no timeout', async () => {
	const { form, doc, turnstile } = setup({ options: { timeoutMs: 20 } });
	form.fire('focusin');
	turnstile.options()['before-interactive-callback']();
	form.fireSubmit();
	await sleep(100);
	assert.deepEqual(doc.submitted, []);
});

test('api script failure submits without token', () => {
	const form = fakeForm(`${BASE}/login/signIn`);
	const doc = fakeDoc([form]);
	bindForm(form, 'login', CONFIG, () => undefined, doc, { apiFailed: () => true });
	form.fireSubmit();
	assert.deepEqual(doc.submitted, [form]);
});

test('api that fails to load after submit submits without token', async () => {
	let failed = false;
	const form = fakeForm(`${BASE}/login/signIn`);
	const doc = fakeDoc([form]);
	bindForm(form, 'login', CONFIG, () => undefined, doc, { apiFailed: () => failed, pollMs: 5 });
	form.fireSubmit();
	assert.deepEqual(doc.submitted, []);
	failed = true;
	await sleep(30);
	assert.deepEqual(doc.submitted, [form]);
});

test('an api that never appears is given up after the timeout', async () => {
	const form = fakeForm(`${BASE}/login/signIn`);
	const doc = fakeDoc([form]);
	bindForm(form, 'login', CONFIG, () => undefined, doc, { timeoutMs: 20, pollMs: 5 });
	form.fire('focusin');
	await sleep(50);
	// Turnstile could not start: a submit goes at once, without a token.
	form.fireSubmit();
	assert.deepEqual(doc.submitted, [form]);
});

test('a render that throws submits without token', () => {
	const turnstile = fakeTurnstile();
	turnstile.render = () => {
		throw new Error('bad sitekey');
	};
	const { form, doc } = setup({ turnstile });
	form.fireSubmit();
	assert.deepEqual(doc.submitted, [form]);
});

test('double submit after submitting is prevented', () => {
	const { form, doc, turnstile } = setup();
	form.fireSubmit();
	turnstile.solve('tok');
	assert.equal(form.fireSubmit().defaultPrevented, true);
	assert.deepEqual(doc.submitted, [form]);
});

test('a second submit while the browser submits with a token is prevented', () => {
	const { form, turnstile } = setup();
	form.fire('focusin');
	turnstile.solve('tok');
	assert.equal(form.fireSubmit().defaultPrevented, false);
	assert.equal(form.fireSubmit().defaultPrevented, true);
});

test('pageshow persisted clears the guard and resets the widget', () => {
	const { form, doc, turnstile } = setup();
	form.fireSubmit();
	turnstile.solve('tok');
	doc.defaultView.fire('pageshow', { persisted: true });
	assert.deepEqual(turnstile.resets, ['w1']);
	turnstile.solve('tok2');
	assert.equal(form.fireSubmit().defaultPrevented, false);
});

test('submits when a field named submit shadows form.submit', () => {
	const { form, doc, turnstile } = setup();
	form.submit = fakeInput({ name: 'submit' });
	form.fireSubmit();
	turnstile.solve('tok');
	assert.deepEqual(doc.submitted, [form]);
});

test('isRetryableError', () => {
	for (const code of ['110600', '110620', '200500', '300030', '600010']) {
		assert.equal(isRetryableError(code), true, code);
	}
	for (const code of ['110100', '110110', '110200', '200100', '400020', '400021', '400070', '', undefined]) {
		assert.equal(isRetryableError(code), false, String(code));
	}
});

test('init loads api.js lazily, once, on focus of a protected form', () => {
	const login = fakeForm(`${BASE}/login/signIn`);
	const search = fakeForm(`${BASE}/search/search`);
	const doc = fakeDoc([login, search]);
	doc.readyState = 'complete';
	const win = { pkpTurnstile: CONFIG };
	init(win, doc);
	assert.equal(doc.scripts.length, 0, 'not loaded on page view');
	search.fire('focusin');
	assert.equal(doc.scripts.length, 0, 'unrelated form');
	login.fire('focusin');
	login.fire('focusin');
	assert.equal(doc.scripts.length, 1);
	assert.equal(doc.scripts[0].src, API_URL);
	assert.equal(doc.scripts[0].async, true);
	win.turnstile = fakeTurnstile();
});

test('init shows the widget at once on the form the page is built around', () => {
	const headerLogin = fakeForm(`${BASE}/login/signIn`);
	const register = fakeForm(`${BASE}/user/register`);
	const doc = fakeDoc([headerLogin, register]);
	doc.readyState = 'complete';
	const turnstile = fakeTurnstile();
	init({ pkpTurnstile: { ...CONFIG, pageAction: 'register' }, turnstile }, doc);
	assert.equal(turnstile.renders.length, 1, 'only the page form, without any visitor action');
	assert.equal(turnstile.renders[0].options.action, 'register');
	headerLogin.fire('focusin');
	assert.equal(turnstile.renders.length, 2, 'other forms still wait to be used');
});

test('init loads api.js at once on the page of a protected form', () => {
	const doc = fakeDoc([fakeForm(`${BASE}/login/signIn`)]);
	doc.readyState = 'complete';
	const win = { pkpTurnstile: { ...CONFIG, pageAction: 'login' } };
	init(win, doc);
	assert.equal(doc.scripts.length, 1);
	win.turnstile = fakeTurnstile();
});

test('init does not load api.js when the page has no protected form', () => {
	const doc = fakeDoc([fakeForm(`${BASE}/search/search`)]);
	doc.readyState = 'complete';
	init({ pkpTurnstile: CONFIG }, doc);
	assert.equal(doc.scripts.length, 0);
});

test('init binds only protected forms after DOMContentLoaded', () => {
	const login = fakeForm(`${BASE}/login/signIn`);
	const search = fakeForm(`${BASE}/search/search`);
	const doc = fakeDoc([login, search]);
	const turnstile = fakeTurnstile();
	init({ pkpTurnstile: CONFIG, turnstile }, doc);
	login.fireSubmit();
	assert.equal(turnstile.renders.length, 0, 'not bound before DOMContentLoaded');
	doc.fire('DOMContentLoaded');
	search.fireSubmit();
	assert.equal(turnstile.renders.length, 0);
	login.fireSubmit();
	assert.equal(turnstile.renders.length, 1);
	assert.equal(doc.scripts.length, 0, 'api already on the page');
});

test('init renders one widget per protected form', () => {
	const header = fakeForm(`${BASE}/login/signIn`);
	const page = fakeForm(`${BASE}/login/signIn`);
	const doc = fakeDoc([header, page]);
	doc.readyState = 'complete';
	const turnstile = fakeTurnstile();
	init({ pkpTurnstile: CONFIG, turnstile }, doc);
	header.fire('focusin');
	page.fire('focusin');
	assert.equal(turnstile.renders.length, 2);
	assert.notEqual(turnstile.renders[0].container, turnstile.renders[1].container);
});

test('init resolves relative form actions against the page URL', () => {
	const login = fakeForm('/index.php/liv/login/signIn');
	const doc = fakeDoc([login]);
	const turnstile = fakeTurnstile();
	init({ pkpTurnstile: CONFIG, turnstile }, doc);
	doc.fire('DOMContentLoaded');
	login.fireSubmit();
	assert.equal(turnstile.renders.length, 1);
});

test('init does nothing without config', () => {
	const doc = fakeDoc([fakeForm(`${BASE}/login/signIn`)]);
	assert.doesNotThrow(() => init({}, doc));
	assert.doesNotThrow(() => doc.fire('DOMContentLoaded'));
});

test('init binds at once when the page is already parsed', () => {
	const login = fakeForm(`${BASE}/login/signIn`);
	const doc = fakeDoc([login]);
	doc.readyState = 'complete';
	const turnstile = fakeTurnstile();
	init({ pkpTurnstile: CONFIG, turnstile }, doc);
	login.fireSubmit();
	assert.equal(turnstile.renders.length, 1);
});
