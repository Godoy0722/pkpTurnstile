/**
 * Reads the test settings from tests/e2e/.env (when present) and the process environment.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const E2E_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_DIR = path.join(E2E_DIR, '.state');
export const ADMIN_STATE = path.join(STATE_DIR, 'admin.json');
export const USER_STATE = path.join(STATE_DIR, 'user.json');
/** Set by global setup when it turned the reCAPTCHA v3 plugin off. */
export const RECAPTCHA_V3_STATE = path.join(STATE_DIR, 'recaptchaV3.json');
/**
 * One user agent for every browser context and API client. PKP drops a
 * session used with another user agent, and headed and headless Chromium
 * report different ones.
 */
export const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 turnstile-e2e';

const envFile = path.join(E2E_DIR, '.env');
if (fs.existsSync(envFile)) {
	process.loadEnvFile(envFile);
}

const e = process.env;

/** Cloudflare's published test keys (they work on any domain, localhost included). */
export const TEST_KEYS = {
	passSiteKey: '1x00000000000000000000AA',
	failSiteKey: '2x00000000000000000000AB',
	interactiveSiteKey: '3x00000000000000000000FF',
	passSecret: '1x0000000000000000000000000000000AA',
	failSecret: '2x0000000000000000000000000000000AA',
	dummyToken: 'XXXX.DUMMY.TOKEN.XXXX',
};

/** Cloudflare's test secrets accept any token, so forged tokens cannot be shown with them. */
export const usesTestSecret = () => /^[123]x0{31}AA$/.test(env.secretKey);

export const env = {
	baseUrl: (e.BASE_URL || '').replace(/\/+$/, ''),
	contextPath: e.CONTEXT_PATH || '',
	urlLocale: e.URL_LOCALE || 'en',
	app: (e.APP || 'ojs').toLowerCase(),
	adminUser: e.ADMIN_USER || '',
	adminPass: e.ADMIN_PASS || '',
	// Keys of the baseline; Cloudflare's always-pass test keys unless set.
	siteKey: e.TURNSTILE_SITE_KEY || TEST_KEYS.passSiteKey,
	secretKey: e.TURNSTILE_SECRET_KEY || TEST_KEYS.passSecret,
	// A real widget with localhost in its hostnames (project "realKeys" only).
	realSiteKey: e.TURNSTILE_REAL_SITE_KEY || '',
	realSecretKey: e.TURNSTILE_REAL_SECRET_KEY || '',
	managerUser: e.MANAGER_USER || '',
	managerPass: e.MANAGER_PASS || '',
	phpErrorLog: e.PHP_ERROR_LOG || '',
	themes: (e.THEMES || '').split(',').map((t) => t.trim()).filter(Boolean),
	// Core captchas a person turned on in config.inc.php before the run: recaptcha, altcha.
	coreCaptchas: (e.CORE_CAPTCHAS || '').split(',').map((c) => c.trim()).filter(Boolean),
};

/** Fail fast with a clear message when a required variable is missing. */
export function requireEnv() {
	const required = {
		BASE_URL: env.baseUrl,
		CONTEXT_PATH: env.contextPath,
		ADMIN_USER: env.adminUser,
		ADMIN_PASS: env.adminPass,
	};
	const missing = Object.keys(required).filter((name) => !required[name]);
	if (missing.length) {
		throw new Error(`Missing e2e settings: ${missing.join(', ')}. Copy .env.example to .env and fill it in.`);
	}
}

/** Messages the tests look for (English UI). */
export const TEXT = {
	captchaError: 'You must complete the validation check used to prevent spam submissions.',
	loginError: 'Invalid username/email or password.',
	lostPasswordSent: 'A confirmation has been sent to your email address',
	registered: 'Registration complete',
	passwordsDoNotMatch: 'The passwords do not match.',
	emailExists: 'The selected email address is already in use by another user.',
	usernameExists: 'The selected username is already in use by another user.',
	siteKeyRequired: 'The site key is required.',
	secretSaved: 'A secret key is saved. Leave this field empty to keep it.',
	testKeys: 'Cloudflare test keys are saved.',
	keyCheckSecret: 'Cloudflare rejected the secret key for this site key.',
	keyCheckSiteKey: 'Cloudflare refused the site key.',
	keyCheckDomain: "Cloudflare refused this site's address",
	keyCheckBrowser: 'Your browser could not reach Cloudflare, so the keys could not be checked.',
	coreCaptchaRequirement: 'To use this plugin, the built-in captchas must be turned off',
	coreCaptchaSaveBlocked: 'The settings cannot be saved while another captcha is on',
	recaptchaV3Warning: 'The reCAPTCHA v3 plugin is enabled.',
	coreCaptchaWarning: {
		recaptcha: 'The built-in reCAPTCHA v2 is turned on in config.inc.php',
		altcha: 'The built-in ALTCHA is turned on in config.inc.php',
	},
};

/**
 * The user registered by global setup.
 *
 * @return {{username: string, password: string, email: string}}
 */
export function testUser() {
	if (!fs.existsSync(USER_STATE)) {
		throw new Error('No test user; global setup did not register one.');
	}
	return JSON.parse(fs.readFileSync(USER_STATE, 'utf8'));
}
