<?php

/**
 * @file plugins/generic/pkpTurnstile/tests/ConfigFixture.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @trait ConfigFixture
 *
 * @brief Shared plugin settings fixture for the Turnstile tests.
 */

import('plugins.generic.pkpTurnstile.classes.TurnstileConfig');

trait ConfigFixture {
	/**
	 * Valid plugin settings. A null override removes the key.
	 */
	protected static function validSettings(array $overrides = []): array {
		$settings = array_merge([
			TurnstileConfig::SETTING_SITE_KEY => 'site-key',
			TurnstileConfig::SETTING_SECRET_KEY => 'secret-key',
			TurnstileConfig::SETTING_CAPTCHA_ON_LOGIN => true,
			TurnstileConfig::SETTING_CAPTCHA_ON_REGISTER => true,
			TurnstileConfig::SETTING_CAPTCHA_ON_LOST_PASSWORD => true,
			TurnstileConfig::SETTING_ENFORCE_HOSTNAME => false,
		], $overrides);
		return array_filter($settings, function ($value) {
			return $value !== null;
		});
	}

	/**
	 * @param string[] $enabledCoreCaptchas core [captcha] switches that are on
	 */
	protected static function makeConfig(array $overrides = [], array $enabledCoreCaptchas = []): TurnstileConfig {
		return TurnstileConfig::fromArray(static::validSettings($overrides), $enabledCoreCaptchas);
	}

	/**
	 * Give the test locale (PKP's mock AppLocale, which ignores registered
	 * locale files) the plugin's English messages. The mock does not fill in
	 * {$params}, so messages with parameters keep their placeholders.
	 */
	protected static function loadPluginTranslations(): void {
		$po = file_get_contents(dirname(__DIR__) . '/locale/en_US/locale.po');
		preg_match_all('/^msgid "(.+)"\nmsgstr ((?:".*"\n?)+)/m', $po, $matches, PREG_SET_ORDER);
		$translations = [];
		foreach ($matches as $match) {
			preg_match_all('/"(.*)"/', $match[2], $parts);
			$translations[$match[1]] = stripcslashes(implode('', $parts[1]));
		}
		AppLocale::setTranslations($translations);
	}

	/**
	 * Run $callback with the core captchas in $enabled on and the others off,
	 * in memory only, then restore the [captcha] section. Nothing is written
	 * to config.inc.php.
	 *
	 * @param string[] $enabled ['recaptcha'] or []
	 */
	protected function withCoreCaptchas(array $enabled, callable $callback) {
		$data = &Config::getData();
		$hadSection = array_key_exists('captcha', $data);
		$old = $hadSection ? $data['captcha'] : null;
		foreach (TurnstileConfig::CORE_CAPTCHAS as $name) {
			$data['captcha'][$name] = in_array($name, $enabled, true);
		}
		try {
			return $callback();
		} finally {
			if ($hadSection) {
				$data['captcha'] = $old;
			} else {
				unset($data['captcha']);
			}
		}
	}

	/** The core captchas of 3.3 (only reCAPTCHA v2). */
	public static function coreCaptchaProvider(): array {
		return [
			'reCAPTCHA v2' => [['recaptcha']],
		];
	}

	/**
	 * Register a PluginSettingsDAO that answers only whether the recaptchaV3
	 * plugin is enabled. The test class must list 'PluginSettingsDAO' in
	 * getMockedDAOs(), so the real DAO is restored after the test.
	 */
	protected function mockRecaptchaV3Plugin(bool $enabled): void {
		$dao = $this->createMock(PluginSettingsDAO::class);
		$dao->method('getSetting')->willReturnCallback(function ($contextId, $pluginName, $settingName) use ($enabled) {
			$this->assertSame(0, $contextId);
			$this->assertSame(['recaptchav3plugin', 'enabled'], [$pluginName, $settingName]);
			return $enabled ? true : null;
		});
		DAORegistry::registerDAO('PluginSettingsDAO', $dao);
	}
}
