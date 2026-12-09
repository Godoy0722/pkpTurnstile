/**
 * @file plugins/generic/pkpTurnstile/js/turnstileKeyCheck.js
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * Key check of the settings form. Before each save, a Turnstile widget with
 * the typed site key is shown above the buttons and its token is posted with
 * the form, so the server can verify it with the typed secret key.
 */
(function () {
	'use strict';

	var TIMEOUT_MS = 15000;
	var POLL_MS = 100;
	var INVALID_SITE_KEY = 'invalid-site-key';
	var DOMAIN = 'domain';
	var UNREACHABLE = 'unreachable';

	/**
	 * The problem a Turnstile client error code stands for.
	 *
	 * @param {string} code error code passed to error-callback
	 * @return {string|null} invalid-site-key, domain or unreachable; null when Turnstile retries by itself
	 */
	function browserErrorFor(code) {
		code = String(code || '');
		if (['110100', '110110', '400020', '400070'].indexOf(code) !== -1) {
			return INVALID_SITE_KEY;
		}
		if (code === '110200' || code === '400021') {
			return DOMAIN;
		}
		if (code === '110600' || code === '110620' || code === '200500' || /^(300|600)\d+$/.test(code)) {
			return null;
		}
		return UNREACHABLE;
	}

	/**
	 * Cloudflare's script is loaded once per page; the last check's widget is removed before the next.
	 */
	function sharedState(win) {
		if (!win.pkpTurnstileKeyCheckApi) {
			win.pkpTurnstileKeyCheckApi = {requested: false, failed: false, widgetId: null};
		}
		return win.pkpTurnstileKeyCheckApi;
	}

	/**
	 * Get a token for siteKey from a new widget in container.
	 *
	 * @param {Window} win
	 * @param {{apiUrl: string, action: string}} config
	 * @param {string} siteKey
	 * @param {function({token?: string, error?: string})} done called once
	 * @param {HTMLElement} container where the widget is shown
	 * @param {{timeoutMs?: number, pollMs?: number}} [options] timeoutMs: how long to wait while no challenge is shown
	 */
	function getToken(win, config, siteKey, done, container, options) {
		options = options || {};
		var state = sharedState(win);
		var finished = false;
		var giveUpTimer = win.setTimeout(function () {
			finish({error: UNREACHABLE});
		}, options.timeoutMs || TIMEOUT_MS);

		function finish(result) {
			if (finished) {
				return;
			}
			finished = true;
			win.clearTimeout(giveUpTimer);
			done(result);
		}

		function render(turnstile) {
			if (state.widgetId !== null) {
				try {
					turnstile.remove(state.widgetId);
				} catch (e) {
					// Gone with a closed settings window.
				}
				state.widgetId = null;
			}
			try {
				state.widgetId = turnstile.render(container, {
					sitekey: siteKey,
					action: config.action,
					callback: function (token) {
						finish(typeof token === 'string' && token ? {token: token} : {error: UNREACHABLE});
					},
					'error-callback': function (code) {
						var error = browserErrorFor(code);
						if (error) {
							finish({error: error});
						}
					},
					'before-interactive-callback': function () {
						// The administrator is asked to tick the widget: wait for it.
						win.clearTimeout(giveUpTimer);
					},
				});
			} catch (e) {
				// Turnstile throws for a site key it cannot use.
				finish({error: INVALID_SITE_KEY});
			}
		}

		if (!win.turnstile && !state.requested) {
			state.requested = true;
			var script = win.document.createElement('script');
			script.src = config.apiUrl;
			script.async = true;
			script.onerror = function () {
				state.failed = true;
				state.requested = false;
			};
			win.document.head.appendChild(script);
		}

		(function poll() {
			if (finished) {
				return;
			}
			if (win.turnstile && typeof win.turnstile.render === 'function') {
				render(win.turnstile);
			} else if (state.failed) {
				state.failed = false;
				finish({error: UNREACHABLE});
			} else {
				win.setTimeout(poll, options.pollMs || POLL_MS);
			}
		})();
	}

	/**
	 * Hold each submit of the settings form until the key check is done.
	 * Registered for the capture phase, so it runs before the form handler.
	 *
	 * @param {HTMLFormElement} form
	 * @param {{tokenField: string, errorField: string}} config
	 * @param {Window} win
	 * @param {function} [fetchToken] getToken by default
	 */
	function attach(form, config, win, fetchToken) {
		fetchToken = fetchToken || getToken;
		var checked = false;
		var checking = false;

		function field(name) {
			return form.querySelector('[name="' + name + '"]');
		}

		function resubmit() {
			// requestSubmit fires the submit event at once, so the flag covers only that event.
			checked = true;
			try {
				form.requestSubmit();
			} finally {
				checked = false;
			}
		}

		form.addEventListener('submit', function (event) {
			if (checked) {
				return;
			}
			var siteKey = String((field('siteKey') || {}).value || '').trim();
			if (!siteKey) {
				// The form's own check reports the empty site key.
				return;
			}
			event.preventDefault();
			event.stopImmediatePropagation();
			if (checking) {
				return;
			}
			checking = true;
			field(config.tokenField).value = '';
			field(config.errorField).value = '';
			fetchToken(win, config, siteKey, function (result) {
				checking = false;
				field(config.tokenField).value = result.token || '';
				field(config.errorField).value = result.token ? '' : (result.error || UNREACHABLE);
				resubmit();
			}, form.querySelector('.pkp_turnstile_keyCheck'));
		}, true);
	}

	var exported = {attach: attach, getToken: getToken, browserErrorFor: browserErrorFor};
	if (typeof module !== 'undefined' && module.exports) {
		module.exports = exported;
	} else {
		window.pkpTurnstileKeyCheck = exported;
	}
})();
