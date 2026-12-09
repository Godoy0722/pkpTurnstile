/**
 * @file plugins/generic/pkpTurnstile/tests/js/turnstileKeyCheck.test.mjs
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * Unit tests for js/turnstileKeyCheck.js (the key check in the settings form).
 * Run with: node --test 'plugins/generic/pkpTurnstile/tests/js/*.test.mjs'
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { attach, getToken, browserErrorFor } = require('../../js/turnstileKeyCheck.js');

const CONFIG = {
	apiUrl: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
	action: 'admin_settings',
	tokenField: 'keyCheckToken',
	errorField: 'keyCheckError',
};

const flush = () => new Promise((resolve) => setImmediate(resolve));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The settings form: site key and the two hidden fields; requestSubmit re-dispatches submit. */
function fakeForm(siteKey = 'site-key') {
	const listeners = [];
	const fields = {
		siteKey: { value: siteKey },
		keyCheckToken: { value: 'stale' },
		keyCheckError: { value: 'stale' },
	};
	const container = { className: 'pkp_turnstile_keyCheck' };
	const form = {
		fields,
		container,
		events: [],
		addEventListener(type, fn, capture) {
			assert.equal(type, 'submit');
			assert.equal(capture, true, 'registered for the capture phase, before the form handler');
			listeners.push(fn);
		},
		querySelector(selector) {
			if (selector === '.pkp_turnstile_keyCheck') {
				return container;
			}
			const match = /^\[name="(.+)"\]$/.exec(selector);
			return (match && fields[match[1]]) || null;
		},
		fireSubmit() {
			const event = {
				defaultPrevented: false,
				stopped: false,
				preventDefault() {
					this.defaultPrevented = true;
				},
				stopImmediatePropagation() {
					this.stopped = true;
				},
			};
			form.events.push(event);
			listeners.forEach((fn) => fn(event));
			return event;
		},
		requestSubmit() {
			form.fireSubmit();
		},
	};
	return form;
}

/** A fetchToken stub; call release(result) to answer. */
function fakeFetch() {
	const calls = [];
	const fetch = (win, config, siteKey, done, container) => calls.push({ siteKey, done, container });
	return { calls, fetch, release: (result, i = 0) => calls[i].done(result) };
}

test('submit is held until Cloudflare answers, then sent with the token', () => {
	const form = fakeForm();
	const fetchStub = fakeFetch();
	attach(form, CONFIG, {}, fetchStub.fetch);
	const first = form.fireSubmit();
	assert.equal(first.defaultPrevented, true);
	assert.equal(first.stopped, true, 'the form handler does not see the held submit');
	assert.equal(fetchStub.calls.length, 1);
	assert.equal(fetchStub.calls[0].siteKey, 'site-key');
	assert.equal(form.fields.keyCheckToken.value, '', 'stale token cleared');

	fetchStub.release({ token: 'tok' });
	const resent = form.events[1];
	assert.equal(resent.defaultPrevented, false);
	assert.equal(resent.stopped, false);
	assert.equal(form.fields.keyCheckToken.value, 'tok');
	assert.equal(form.fields.keyCheckError.value, '');
});

test('a problem in the browser is posted instead of a token', () => {
	const form = fakeForm();
	const fetchStub = fakeFetch();
	attach(form, CONFIG, {}, fetchStub.fetch);
	form.fireSubmit();
	fetchStub.release({ error: 'invalid-site-key' });
	assert.equal(form.fields.keyCheckToken.value, '');
	assert.equal(form.fields.keyCheckError.value, 'invalid-site-key');
	assert.equal(form.events.length, 2);
});

test('the typed site key is trimmed', () => {
	const form = fakeForm('  key-2  ');
	const fetchStub = fakeFetch();
	attach(form, CONFIG, {}, fetchStub.fetch);
	form.fireSubmit();
	assert.equal(fetchStub.calls[0].siteKey, 'key-2');
});

test('every save is checked again, also after a rejected save', () => {
	const form = fakeForm();
	const fetchStub = fakeFetch();
	attach(form, CONFIG, {}, fetchStub.fetch);
	form.fireSubmit();
	fetchStub.release({ token: 'tok' });
	form.fields.siteKey.value = 'other-key';
	const again = form.fireSubmit();
	assert.equal(again.defaultPrevented, true);
	assert.equal(fetchStub.calls.length, 2);
	assert.equal(fetchStub.calls[1].siteKey, 'other-key');
});

test('clicks while checking do not start a second check', () => {
	const form = fakeForm();
	const fetchStub = fakeFetch();
	attach(form, CONFIG, {}, fetchStub.fetch);
	form.fireSubmit();
	const second = form.fireSubmit();
	assert.equal(second.defaultPrevented, true);
	assert.equal(fetchStub.calls.length, 1);
});

test('an empty site key is left to the form checks', () => {
	const form = fakeForm('   ');
	const fetchStub = fakeFetch();
	attach(form, CONFIG, {}, fetchStub.fetch);
	const event = form.fireSubmit();
	assert.equal(event.defaultPrevented, false);
	assert.equal(fetchStub.calls.length, 0);
});


test('the widget is rendered in the form\'s key check container', () => {
	const form = fakeForm();
	const fetchStub = fakeFetch();
	attach(form, CONFIG, {}, fetchStub.fetch);
	form.fireSubmit();
	assert.equal(fetchStub.calls[0].container, form.container);
});

//
// getToken: a widget in the settings form
//
/** A turnstile API stand-in; widgets are numbered w1, w2, ... */
function fakeTurnstile() {
	const t = {
		renders: [],
		removed: [],
		render(container, options) {
			t.renders.push({ container, options });
			return 'w' + t.renders.length;
		},
		remove(id) {
			t.removed.push(id);
		},
		last() {
			return t.renders.at(-1).options;
		},
	};
	return t;
}

/** A window; turnstile appears when its script is added (unless scriptFails). */
function fakeWindow({ turnstile = fakeTurnstile(), loaded = false, scriptFails = false } = {}) {
	const scripts = [];
	const win = {
		scripts,
		setTimeout,
		clearTimeout,
		document: {
			createElement: () => ({}),
			head: {
				appendChild(script) {
					scripts.push(script);
					setImmediate(() => {
						if (scriptFails) {
							script.onerror();
						} else {
							win.turnstile = turnstile;
						}
					});
				},
			},
		},
	};
	if (loaded) {
		win.turnstile = turnstile;
	}
	return { win, turnstile };
}

const CONTAINER = { className: 'pkp_turnstile_keyCheck' };
const tokenFor = (win, siteKey, options) => new Promise((resolve) => getToken(win, CONFIG, siteKey, resolve, CONTAINER, options));

test('getToken loads Cloudflare once and renders the typed key in the form', async () => {
	const { win, turnstile } = fakeWindow();
	const result = tokenFor(win, 'typed-key', { pollMs: 5 });
	await sleep(20);
	assert.equal(win.scripts.length, 1);
	assert.equal(win.scripts[0].src, CONFIG.apiUrl);
	assert.equal(turnstile.renders.length, 1);
	assert.equal(turnstile.renders[0].container, CONTAINER);
	assert.equal(turnstile.last().sitekey, 'typed-key');
	assert.equal(turnstile.last().action, 'admin_settings');
	turnstile.last().callback('tok');
	assert.deepEqual(await result, { token: 'tok' });
});

test('renders one widget per check and removes the previous one', async () => {
	const { win, turnstile } = fakeWindow({ loaded: true });
	const first = tokenFor(win, 'key-1');
	turnstile.last().callback('tok1');
	await first;
	const second = tokenFor(win, 'key-2');
	assert.deepEqual(turnstile.removed, ['w1']);
	assert.equal(turnstile.renders.length, 2);
	assert.equal(win.scripts.length, 0, 'api already loaded');
	turnstile.last().callback('tok2');
	assert.deepEqual(await second, { token: 'tok2' });
});

test('a refused site key is reported', async () => {
	const { win, turnstile } = fakeWindow({ loaded: true });
	const result = tokenFor(win, 'bad');
	turnstile.last()['error-callback']('110100');
	assert.deepEqual(await result, { error: 'invalid-site-key' });
});

test('a domain that is not on the widget is reported', async () => {
	const { win, turnstile } = fakeWindow({ loaded: true });
	const result = tokenFor(win, 'key');
	turnstile.last()['error-callback']('110200');
	assert.deepEqual(await result, { error: 'domain' });
});

test('a retryable error keeps waiting for the token', async () => {
	const { win, turnstile } = fakeWindow({ loaded: true });
	let done = null;
	getToken(win, CONFIG, 'key', (result) => (done = result), CONTAINER);
	turnstile.last()['error-callback']('600010');
	assert.equal(done, null);
	turnstile.last().callback('tok');
	assert.deepEqual(done, { token: 'tok' });
});

test('a render that throws reports the site key', async () => {
	const { win, turnstile } = fakeWindow({ loaded: true });
	turnstile.render = () => {
		throw new Error('Invalid sitekey');
	};
	assert.deepEqual(await tokenFor(win, 'bad'), { error: 'invalid-site-key' });
});

test('script failure reports unreachable', async () => {
	const { win } = fakeWindow({ scriptFails: true });
	assert.deepEqual(await tokenFor(win, 'key', { pollMs: 5 }), { error: 'unreachable' });
});

test('getToken gives up after the timeout while no challenge is shown', async () => {
	const { win } = fakeWindow({ loaded: true });
	assert.deepEqual(await tokenFor(win, 'key', { timeoutMs: 20 }), { error: 'unreachable' });
});

test('an interactive challenge waits for the admin past the timeout', async () => {
	const { win, turnstile } = fakeWindow({ loaded: true });
	let done = null;
	getToken(win, CONFIG, 'key', (result) => (done = result), CONTAINER, { timeoutMs: 20 });
	turnstile.last()['before-interactive-callback']();
	await sleep(60);
	assert.equal(done, null);
	turnstile.last().callback('tok');
	assert.deepEqual(done, { token: 'tok' });
});

test('only the first answer counts', async () => {
	const { win, turnstile } = fakeWindow({ loaded: true });
	const answers = [];
	getToken(win, CONFIG, 'key', (result) => answers.push(result), CONTAINER);
	turnstile.last().callback('tok');
	turnstile.last()['error-callback']('110100');
	turnstile.last().callback('tok2');
	assert.deepEqual(answers, [{ token: 'tok' }]);
});

test('browserErrorFor maps Cloudflare codes', () => {
	const expected = {
		110100: 'invalid-site-key',
		110110: 'invalid-site-key',
		400020: 'invalid-site-key',
		400070: 'invalid-site-key',
		110200: 'domain',
		400021: 'domain',
		200100: 'unreachable',
		'': 'unreachable',
		110600: null,
		110620: null,
		200500: null,
		300030: null,
		600010: null,
	};
	for (const [code, error] of Object.entries(expected)) {
		assert.equal(browserErrorFor(code), error, code);
	}
});
