<?php

/**
 * @file plugins/generic/pkpTurnstile/classes/TurnstileConfig.php
 *
 * Copyright (c) 2026 Simon Fraser University
 * Copyright (c) 2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileConfig
 *
 * @ingroup plugins_generic_pkpTurnstile
 *
 * @brief Read-only, validated plugin settings.
 */

namespace APP\plugins\generic\pkpTurnstile\classes;

use APP\plugins\generic\pkpTurnstile\PkpTurnstilePlugin;
use APP\core\Application;
use PKP\config\Config;
use PKP\db\DAORegistry;
use PKP\plugins\PluginSettingsDAO;

final class TurnstileConfig
{
    public const ACTION_LOGIN = 'login';
    public const ACTION_REGISTER = 'register';
    public const ACTION_LOST_PASSWORD = 'lost_password';

    /** Switches of the [captcha] section of config.inc.php (reCAPTCHA v2 and ALTCHA). */
    public const CORE_CAPTCHAS = ['recaptcha', 'altcha'];

    /** Name shown for the reCAPTCHA v3 plugin when it is enabled. */
    public const RECAPTCHA_V3_PLUGIN = 'recaptchaV3';

    /** Cloudflare's published test secret keys. */
    public const TEST_SECRET_KEYS = [
        '1x0000000000000000000000000000000AA',
        '2x0000000000000000000000000000000AA',
        '3x0000000000000000000000000000000AA',
    ];

    public const SETTING_SITE_KEY = 'siteKey';
    public const SETTING_SECRET_KEY = 'secretKey';
    public const SETTING_CAPTCHA_ON_LOGIN = 'captchaOnLogin';
    public const SETTING_CAPTCHA_ON_REGISTER = 'captchaOnRegister';
    public const SETTING_CAPTCHA_ON_LOST_PASSWORD = 'captchaOnLostPassword';
    public const SETTING_ENFORCE_HOSTNAME = 'enforceHostname';

    public const SETTING_NAMES = [
        self::SETTING_SITE_KEY,
        self::SETTING_SECRET_KEY,
        self::SETTING_CAPTCHA_ON_LOGIN,
        self::SETTING_CAPTCHA_ON_REGISTER,
        self::SETTING_CAPTCHA_ON_LOST_PASSWORD,
        self::SETTING_ENFORCE_HOSTNAME,
    ];

    /** Setting that turns on the protection of each action. */
    private const ACTION_SETTINGS = [
        self::ACTION_LOGIN => self::SETTING_CAPTCHA_ON_LOGIN,
        self::ACTION_REGISTER => self::SETTING_CAPTCHA_ON_REGISTER,
        self::ACTION_LOST_PASSWORD => self::SETTING_CAPTCHA_ON_LOST_PASSWORD,
    ];

    private string $siteKey;
    private string $secretKey;
    private bool $enforceHostname;
    /** @var string[] */
    private array $conflictingCaptchas;
    /** @var array<string,bool> keyed by action */
    private array $protectionByAction = [];

    private function __construct(array $settings, array $conflictingCaptchas)
    {
        $this->siteKey = self::toTrimmedString($settings[self::SETTING_SITE_KEY] ?? null);
        $this->secretKey = self::toTrimmedString($settings[self::SETTING_SECRET_KEY] ?? null);
        $this->enforceHostname = self::isOn($settings[self::SETTING_ENFORCE_HOSTNAME] ?? null);
        $this->conflictingCaptchas = array_values($conflictingCaptchas);
        foreach (self::ACTION_SETTINGS as $action => $setting) {
            $this->protectionByAction[$action] = self::isOn($settings[$setting] ?? null);
        }
    }

    /**
     * @param array $settings setting name => stored value
     * @param string[] $conflictingCaptchas the other captchas that are on
     */
    public static function fromArray(array $settings, array $conflictingCaptchas = []): self
    {
        return new self($settings, $conflictingCaptchas);
    }

    /**
     * The other captchas that are on. For reCAPTCHA v3 its saved "enabled"
     * setting is read, so the answer does not depend on which plugin loads first.
     *
     * @return string[] names from CORE_CAPTCHAS, then maybe RECAPTCHA_V3_PLUGIN
     */
    public static function readConflictingCaptchas(): array
    {
        $captchasOn = array_values(array_filter(self::CORE_CAPTCHAS, fn ($name) => (bool) Config::getVar('captcha', $name)));

        /** @var PluginSettingsDAO $pluginSettingsDao */
        $pluginSettingsDao = DAORegistry::getDAO('PluginSettingsDAO');

        if ($pluginSettingsDao->getSetting(Application::SITE_CONTEXT_ID, 'recaptchav3plugin', 'enabled')) {
            $captchasOn[] = self::RECAPTCHA_V3_PLUGIN;
        }

        return $captchasOn;
    }

    public static function fromPlugin(PkpTurnstilePlugin $plugin): self
    {
        $contextId = $plugin->getSettingsContextId();
        $settings = [];

        foreach (self::SETTING_NAMES as $name) {
            $settings[$name] = $plugin->getSetting($contextId, $name);
        }

        return new self($settings, self::readConflictingCaptchas());
    }

    public function isActive(): bool
    {
        return !$this->conflictingCaptchas && $this->siteKey !== '' && $this->secretKey !== '';
    }

    /**
     * @return string[] the other captchas that are on
     */
    public function getConflictingCaptchas(): array
    {
        return $this->conflictingCaptchas;
    }

    public function isProtected(string $action): bool
    {
        return $this->isActive() && ($this->protectionByAction[$action] ?? false);
    }

    public function getSiteKey(): string
    {
        return $this->siteKey;
    }

    public function getSecretKey(): string
    {
        return $this->secretKey;
    }

    /**
     * Test secrets accept any token, and their answers have no action and
     * the hostname example.com.
     */
    public function usesTestKeys(): bool
    {
        return in_array($this->secretKey, self::TEST_SECRET_KEYS, true);
    }

    public function enforcesHostname(): bool
    {
        return $this->enforceHostname;
    }

    private static function toTrimmedString($value): string
    {
        return is_string($value) ? trim($value) : '';
    }

    /**
     * Only what the settings DAO returns for a true bool setting counts as on.
     */
    private static function isOn($value): bool
    {
        return $value === true || $value === 1 || $value === '1';
    }
}
