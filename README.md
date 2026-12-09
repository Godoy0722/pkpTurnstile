# Cloudflare Turnstile plugin

Protects three public forms with [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/):

- **Login** (`login/signIn`)
- **Registration** (`user/register`)
- **Lost password** (`login/requestResetPassword`)

It replaces built-in legacy reCAPTCHA v2 support in OJS/OMP/OPS 3.3, 3.4, and 3.5. A small Turnstile widget appears above the submit button: right away on the login, registration and lost password pages, and on login forms elsewhere (a theme's header or sidebar) once the visitor starts using them, so readers of other pages never load Cloudflare's script; most visitors pass without doing anything, and Cloudflare asks some to tick a checkbox. The server checks the widget's token **before** any password check, account lookup or email. On registration, a request without a valid token gets only the captcha error, so it cannot find out whether an email address or username is already registered.

## Supported versions

One plugin branch per PKP version. Each branch works unchanged in OJS, OMP and OPS, because it uses only shared PKP library code.

| Branch | Applications | Minimum PHP |
|---|---|---|
| `stable-3_3_0` | OJS, OMP, OPS 3.3 | 7.3 |
| `stable-3_4_0` | OJS, OMP, OPS 3.4 | 8.1 |
| `stable-3_5_0` | OJS, OMP, OPS 3.5 | 8.2 |

## Installation

1. Disable built-in reCAPTCHA v2 and ALTCHA in `config.inc.php`, and the reCAPTCHA v3 plugin if it is installed (see [Requirements outside the plugin](#requirements-outside-the-plugin)).
2. Copy this folder to `plugins/generic/pkpTurnstile` in your installation.
3. Log in as **site administrator** and open the plugin list:
   - site with several contexts: **Administration → Site Settings → Plugins**;
   - site with one context: the context's **Settings → Website → Plugins** (the application hides the Administration Plugins tab on a single-context site).
4. Enable **Cloudflare Turnstile**, then open its **Settings**.

This is a **site plugin**: one set of settings covers the whole site, including every context. Only site administrators can see and change it: the application hides site plugins from context managers, and refuses their requests to turn it off. The plugin is listed in only one plugin list, the one shown above for your site.

## Create a Turnstile widget

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open **Turnstile** and add a widget. A free Cloudflare account is enough; the site does not need to use Cloudflare otherwise.
2. Add the hostname of every context to the widget's hostnames. Add `localhost` only to a separate widget used for testing.
3. Widget mode: **Managed** is recommended (Cloudflare shows a checkbox only when it needs one). **Non-interactive** also works. **Invisible** hides the widget, so Cloudflare requires you to mention Turnstile in your privacy policy (see Cloudflare's [Turnstile privacy addendum](https://www.cloudflare.com/turnstile-privacy-policy/)).
4. Copy the **site key** and the **secret key** into the plugin settings.

## Requirements outside the plugin

Only one captcha can protect the forms. This plugin stays inactive while another one is on:

- The built-in captchas, reCAPTCHA v2 and ALTCHA, must be **off** in `config.inc.php` (both are off by default):

  ```ini
  [captcha]
  recaptcha = Off
  altcha = Off
  ```

- The **reCAPTCHA v3** plugin, if installed, must be **disabled**.

The settings form always explains this at the top. While another captcha is on, the settings form shows a warning for each one, its **Save** button is disabled (a save sent anyway is refused), and the PHP error log gets the line `Turnstile: plugin inactive because another captcha is on (…)`, naming them.

**The plugin never reads or writes any other `config.inc.php` setting**, and it never changes that file.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| Site key | (empty) | The widget's site key. Required. |
| Secret key | (empty) | The widget's secret key. Required the first time. It is never shown again; leave the field empty to keep the saved secret. |
| Protected forms | all checked | Login, Registration and Lost password can be turned on or off separately. |
| Reject tokens created on a different hostname | unchecked | When checked, the hostname Cloudflare reports must match this site's hostname (the port is ignored). Behind a reverse proxy, make sure the proxy sets `X-Forwarded-Host`, because the site's hostname is read from it. |

Each form's token must also have been made for that form (the widget's *action*: `login`, `register` or `lost_password`); a token made for another form is rejected.

The plugin works only when it is enabled, both keys are set, and no other captcha is on.

### The keys are checked when you save

When you press **Save**, a Turnstile widget with the site key you typed appears under the form, and the server checks its token with the secret key you typed (or the saved secret, if you left the field empty). If Cloudflare shows a checkbox there, tick it; the save waits for you. Keys that do not work are **not saved**, and the settings window says why:

| Mistake | Message |
|---|---|
| Wrong secret key, or a site key and secret key from different widgets | Cloudflare rejected the secret key for this site key. |
| Made-up or mistyped site key | Cloudflare refused the site key. |
| This site's hostname is not in the widget's hostnames | Cloudflare refused this site's address (…). |
| Your browser cannot reach Cloudflare | Your browser could not reach Cloudflare, so the keys could not be checked. |
| The server cannot reach Cloudflare | This server could not reach Cloudflare, so the keys could not be checked. |

The check runs on every save, so Cloudflare must be reachable to change any setting.

### Test keys

Cloudflare publishes [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) that work on any hostname, for example site key `1x00000000000000000000AA` with secret `1x0000000000000000000000000000000AA` (always passes). With a test secret saved, every visitor passes, and the plugin skips the action and hostname checks, because Cloudflare's answers for test secrets carry no action and a fixed hostname. The settings form then shows the warning "Cloudflare test keys are saved. …". Use them only on test installations.

## Content Security Policy

PKP sends no `Content-Security-Policy` header. If your web server adds one, allow `https://challenges.cloudflare.com` in both `script-src` and `frame-src`.

## What happens when something goes wrong

- **Cloudflare can't be reached, or answers with an error:** the request is rejected (fail closed), the same as the built-in captchas. Problems an admin can fix are written to the PHP error log with the prefix `Turnstile:`, for example `Turnstile: not-success [invalid-input-secret]`. Visitors' failed or expired tokens are not logged.
- **The Turnstile script is blocked in the browser, or the widget fails:** the form is still submitted (after at most 15 seconds), and the server shows the validation message "You must complete the validation check used to prevent spam submissions." The visitor can try again.
- **A token expires** (after 300 seconds): the widget gets a new one by itself; a visitor who stays long on the page can still submit.
- **Rollback:** disable the plugin in the plugin list. Nothing else changes; the plugin never touches the application's own captcha settings.

## Tests

### PHP unit tests

```sh
php lib/pkp/lib/vendor/bin/phpunit --stderr -c lib/pkp/tests/phpunit.xml plugins/generic/pkpTurnstile/tests
```

`--stderr` is needed: the tests start sessions, and PHP refuses to configure a session after PHPUnit has printed to standard output. Use a PHP version the application's PHPUnit supports (8.2+ for 3.5).

### JavaScript unit tests

```sh
node --test 'plugins/generic/pkpTurnstile/tests/js/*.test.mjs'
```

Node.js 20 or newer; no npm packages are needed.

### End-to-end tests (Playwright)

The suite in `tests/e2e/` drives a real browser against a running installation and the real Cloudflare service. By default it uses Cloudflare's test keys, so **no Cloudflare account is needed**.

```sh
cd plugins/generic/pkpTurnstile/tests/e2e
npm install
npx playwright install chromium
cp .env.example .env   # then fill it in
npx playwright test --project=default
```

The tests change the plugin settings through the settings form and restore a baseline at the end. If the reCAPTCHA v3 plugin is enabled, the test setup disables it for the run and enables it again at the end. They never change `config.inc.php`. Run them on a test installation only: they create users and log in many times.

| Variable | Required | Example | Used for |
|---|---|---|---|
| `BASE_URL` | yes | `http://localhost:8000` | installation under test |
| `CONTEXT_PATH` | yes | `publicknowledge` | path of the context to test |
| `URL_LOCALE` | no | `en` | locale segment of page URLs (default `en`; the specs read English text) |
| `APP` | yes | `ojs` / `omp` / `ops` | report labels |
| `ADMIN_USER`, `ADMIN_PASS` | yes | | site administrator |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | no | | keys of the baseline (default: the always-pass test keys) |
| `TURNSTILE_REAL_SITE_KEY`, `TURNSTILE_REAL_SECRET_KEY` | for `realKeys` | | a real widget with `localhost` in its hostnames, mode Non-interactive or Invisible |
| `MANAGER_USER`, `MANAGER_PASS` | for `manager` | | a context manager who is not site administrator |
| `PHP_ERROR_LOG` | no | `/var/log/php_errors.log` | lets X2 check the log line too |
| `THEMES` | for `themes` | `bootstrap3,healthSciences` | theme plugin names to test |
| `CORE_CAPTCHAS` | for `coreCaptcha` | `recaptcha,altcha` | the core captchas you turned on yourself in `[captcha]` (`recaptcha = On`, `altcha = On`, or both). Run another project first: the test setup reuses its saved admin session. Without a valid one, also turn off their login switch (`captcha_on_login`, `altcha_on_login`) so the setup can log in. Undo the changes afterwards |

The `default` project includes groups that drive the real admin panel (the plugin list described in Installation, the plugin's checkbox and its Settings modal) and then check the public pages. The tests read the number of contexts and open the matching plugin list:

- `visibility.spec.js` (V1–V2): on a multi-context site the plugin is listed in Administration and not in the context's plugin list (V1); on a single-context site the Administration Plugins tab is absent and the plugin is listed in the context (V2). Each runs only on its kind of site.
- `panel.spec.js` (P1–P6): turning the plugin off and on, each form toggle, secret key, hostname check, and invalid values refused by the modal.
- `site-key.spec.js` (K1): the visitor's browser gets a made-up site key, the saved key with a typo, or a widget that always fails. Every form must still submit within 30 seconds and show the captcha error.
- `key-check.spec.js` (KC1–KC9): the check of the keys when saving: working keys save; a mistyped secret, a secret Cloudflare always rejects, a made-up or mistyped site key and a blocked Cloudflare are each refused with their message, and nothing is saved; a challenge in the modal waits for the admin.
- `conflict.spec.js` (C4): with the reCAPTCHA v3 plugin enabled, the settings warn and cannot be saved, and the forms load no Turnstile.
- `login.spec.js` L11: a widget that always asks for a click (test site key `3x00000000000000000000FF`) holds the submit until the visitor ticks it.

Projects: `default` (always), and the opt-in projects `slow` (waits more than 5 minutes), `realKeys` (replayed tokens, tokens for another form and the hostname check, which test keys cannot show), `coreCaptcha`, `themes` and `manager`. Run one with `npx playwright test --project=<name>`. Each test title starts with a scenario ID (for example `L2`), so `npx playwright test --grep L2` runs a single scenario. The HTML report is written to `playwright-report/index.html`.

Cloudflare may refuse a browser driven by Playwright when real keys are used (widget error `600010`, even with `--headed`); its advice for automated tests is the test keys. Run `realKeys` only where Cloudflare lets that browser through; otherwise check those scenarios by hand.

To watch a run in a visible browser, slowed down: `SLOWMO=800 npx playwright test --project=default --headed --grep L1`. For step-by-step control with a timeline, use `npx playwright test --ui`.
