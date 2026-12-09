/**
 * @file plugins/generic/pkpTurnstile/js/turnstile.js
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * Adds a Turnstile widget to the login, registration and lost password forms,
 * found by the URL they post to, so login forms in theme headers and modals
 * are covered too. The widget is shown at once on the form a page is built
 * around (pkpTurnstile.pageAction), and on other forms when a visitor starts
 * using them.
 * A submit waits for the token; if Turnstile can't run, the form is sent
 * without one and the server shows the captcha error.
 *
 * The configuration comes from window.pkpTurnstile.
 */
(function () {
	'use strict';

	var TIMEOUT_MS = 15000;
	var POLL_MS = 100;
	// Height of Turnstile's normal widget.
	var WIDGET_HEIGHT = '65px';

	/**
	 * Make two URLs comparable: no protocol, no fragment, no trailing slash,
	 * lowercase host, "&amp;" unescaped.
	 *
	 * @param {string} url
	 * @return {string}
	 */
	function normalizeUrl(url) {
		var normalized = String(url || '').trim().replace(/&amp;/g, '&');
		normalized = normalized.replace(/#.*$/, '');
		normalized = normalized.replace(/^[a-z][a-z0-9+.-]*:(?=\/\/)/i, '');
		normalized = normalized.replace(/^\/\/([^/?#]*)/, function (match, host) {
			return '//' + host.toLowerCase();
		});
		return normalized.replace(/\/+$/, '');
	}

	/**
	 * @param {string} formActionUrl absolute form action URL
	 * @param {{action: string, url: string}[]} forms protected forms
	 * @return {string|null} the Turnstile action, or null when not protected
	 */
	function findProtectedAction(formActionUrl, forms) {
		var target = normalizeUrl(formActionUrl);
		if (!target) {
			return null;
		}
		for (var i = 0; i < (forms || []).length; i++) {
			if (normalizeUrl(forms[i].url) === target) {
				return forms[i].action;
			}
		}
		return null;
	}

	/**
	 * Submit without firing another submit event. The prototype method works
	 * even when a field named "submit" hides form.submit.
	 */
	function nativeSubmit(form, doc) {
		var win = doc && doc.defaultView;
		if (win && win.HTMLFormElement) {
			win.HTMLFormElement.prototype.submit.call(form);
		} else {
			form.submit();
		}
	}

	/**
	 * Whether Turnstile retries this client error code by itself.
	 *
	 * @param {string} code error code passed to error-callback
	 * @return {boolean}
	 */
	function isRetryableError(code) {
		code = String(code || '');
		return code === '110600' || code === '110620' || code === '200500' || /^(300|600)\d+$/.test(code);
	}

	/**
	 * Add the widget's container just before the form's first submit control,
	 * or at the end of the form when it has none. It takes the widget's height
	 * at once, so the button does not move under the pointer when the widget
	 * appears.
	 *
	 * @param {HTMLFormElement} form
	 * @param {Document} doc
	 * @return {HTMLElement}
	 */
	function insertContainer(form, doc) {
		var container = doc.createElement('div');
		container.className = 'pkp_turnstile';
		container.style.minHeight = WIDGET_HEIGHT;
		var button = form.querySelector('button[type=submit], input[type=submit], button:not([type])');
		if (button && button.parentNode) {
			button.parentNode.insertBefore(container, button);
		} else {
			form.appendChild(container);
		}
		return container;
	}

	/**
	 * Render the widget when the form is first used, or at once with
	 * options.startNow, and hold a submit until the widget has a token.
	 *
	 * @param {HTMLFormElement} form
	 * @param {string} action Turnstile action name
	 * @param {{siteKey: string}} config
	 * @param {function} getTurnstile returns window.turnstile, undefined until it is loaded
	 * @param {Document} doc
	 * @param {{loadApi?: function, apiFailed?: function, startNow?: boolean, timeoutMs?: number, pollMs?: number}} [options]
	 *  timeoutMs: how long a submit waits for a token while no challenge is shown.
	 */
	function bindForm(form, action, config, getTurnstile, doc, options) {
		options = options || {};
		var timeoutMs = options.timeoutMs || TIMEOUT_MS;
		var pollMs = options.pollMs || POLL_MS;
		var widgetId = null;
		var container = null;
		var started = false;
		// Turnstile can't give a token, so a submit goes at once without one.
		var failed = false;
		// A challenge is shown, so a submit waits as long as the visitor needs.
		var challengeShown = false;
		var waitingForToken = false;
		// Stays true until the page is left, so more clicks send nothing.
		var submitted = false;
		var submitTimer = null;
		var win = doc && doc.defaultView;

		function turnstile() {
			var api = getTurnstile();
			return api && typeof api.render === 'function' ? api : null;
		}

		function submitNow() {
			if (submitted) {
				return;
			}
			submitted = true;
			waitingForToken = false;
			clearTimeout(submitTimer);
			nativeSubmit(form, doc);
		}

		function fail() {
			failed = true;
			if (container) {
				container.style.minHeight = '';
			}
			if (waitingForToken) {
				submitNow();
			}
		}

		function render(api) {
			try {
				widgetId = api.render(container, {
					sitekey: config.siteKey,
					action: action,
					callback: function () {
						if (waitingForToken) {
							submitNow();
						}
					},
					'error-callback': function (code) {
						if (!isRetryableError(code)) {
							fail();
						}
					},
					'before-interactive-callback': function () {
						challengeShown = true;
						clearTimeout(submitTimer);
					},
				});
			} catch (e) {
				fail();
			}
		}

		function waitForApi(startedAt) {
			var api = turnstile();
			if (api) {
				render(api);
			} else if ((options.apiFailed && options.apiFailed()) || Date.now() - startedAt >= timeoutMs) {
				fail();
			} else {
				setTimeout(function () {
					waitForApi(startedAt);
				}, pollMs);
			}
		}

		function start() {
			if (started) {
				return;
			}
			started = true;
			container = insertContainer(form, doc);
			if (options.loadApi) {
				options.loadApi();
			}
			waitForApi(Date.now());
		}

		function hasFreshToken() {
			var api = turnstile();
			if (!api || widgetId === null) {
				return false;
			}
			return !!api.getResponse(widgetId) && !api.isExpired(widgetId);
		}

		if (win && win.addEventListener) {
			// Back button: the page may come back from the browser cache with a used token.
			win.addEventListener('pageshow', function (event) {
				if (!event || !event.persisted) {
					return;
				}
				submitted = false;
				waitingForToken = false;
				var api = turnstile();
				if (api && widgetId !== null) {
					api.reset(widgetId);
				}
			});
		}

		form.addEventListener('focusin', start);
		form.addEventListener('submit', function (event) {
			if (submitted || waitingForToken) {
				event.preventDefault();
				return;
			}
			start();
			if (hasFreshToken()) {
				// The browser submits the form with the token field.
				submitted = true;
				return;
			}
			event.preventDefault();
			if (failed) {
				submitNow();
				return;
			}
			waitingForToken = true;
			if (!challengeShown) {
				submitTimer = setTimeout(submitNow, timeoutMs);
			}
		});

		if (options.startNow) {
			start();
		}
	}

	/**
	 * Resolve a form's action attribute to an absolute URL. The attribute is
	 * read directly because a field named "action" hides form.action.
	 */
	function formActionUrl(form, doc) {
		var action = form.getAttribute('action') || '';
		try {
			return new URL(action, doc.baseURI).href;
		} catch (e) {
			return action;
		}
	}

	/**
	 * Bind every protected form once the page is parsed. Cloudflare's script
	 * is added at once on a page built around one of them, otherwise the first
	 * time one is used.
	 *
	 * @param {Window} win
	 * @param {Document} doc
	 */
	function init(win, doc) {
		var config = win.pkpTurnstile;
		if (!config || !config.forms || !config.forms.length) {
			return;
		}

		var apiScript = {requested: false, failed: false};
		function loadApi() {
			if (apiScript.requested || win.turnstile || !config.apiUrl) {
				return;
			}
			apiScript.requested = true;
			var script = doc.createElement('script');
			script.src = config.apiUrl;
			script.async = true;
			script.onerror = function () {
				apiScript.failed = true;
			};
			(doc.head || doc.documentElement).appendChild(script);
		}

		function bindAll() {
			var forms = doc.forms || [];
			for (var i = 0; i < forms.length; i++) {
				var action = findProtectedAction(formActionUrl(forms[i], doc), config.forms);
				if (action) {
					bindForm(forms[i], action, config, function () {
						return win.turnstile;
					}, doc, {
						loadApi: loadApi,
						apiFailed: function () {
							return apiScript.failed;
						},
						startNow: action === config.pageAction,
					});
				}
			}
		}
		if (doc.readyState === 'loading') {
			doc.addEventListener('DOMContentLoaded', bindAll);
		} else {
			bindAll();
		}
	}

	var exported = {
		normalizeUrl: normalizeUrl,
		findProtectedAction: findProtectedAction,
		isRetryableError: isRetryableError,
		insertContainer: insertContainer,
		bindForm: bindForm,
		init: init,
	};
	if (typeof module !== 'undefined' && module.exports) {
		module.exports = exported;
	} else {
		init(window, document);
	}
})();
