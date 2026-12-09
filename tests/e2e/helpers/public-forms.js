/**
 * The three protected public forms, described once for specs that loop over them.
 */
import { expect } from '@playwright/test';
import { TEXT, testUser } from './env.js';
import { expectLoggedIn, fillLogin, fillLostPassword, fillRegistration, loginForm, lostPasswordForm, newUserData, registerForm } from './forms.js';
import { POST_PATHS, contextUrl } from './urls.js';

export const FORMS = {
	login: {
		action: 'login',
		setting: 'captchaOnLogin',
		path: POST_PATHS.login,
		url: () => contextUrl('login'),
		form: loginForm,
		submit: (page, options) => fillLogin(page, testUser(), options),
		expectSuccess: (page) => expectLoggedIn(page),
	},
	register: {
		action: 'register',
		setting: 'captchaOnRegister',
		path: POST_PATHS.register,
		url: () => contextUrl('user', 'register'),
		form: registerForm,
		submit: (page, options) => fillRegistration(page, newUserData(), options),
		// A successful registration logs the new user in.
		expectSuccess: (page) => expectLoggedIn(page),
	},
	lostPassword: {
		action: 'lost_password',
		setting: 'captchaOnLostPassword',
		path: POST_PATHS.lostPassword,
		url: () => contextUrl('login', 'lostPassword'),
		form: lostPasswordForm,
		submit: (page, options) => fillLostPassword(page, testUser().email, options),
		expectSuccess: (page) => expect(page.getByText(TEXT.lostPasswordSent).first()).toBeVisible(),
	},
};
