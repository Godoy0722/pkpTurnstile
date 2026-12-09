<?php

/**
 * @file plugins/generic/pkpTurnstile/TurnstileSettingsForm.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileSettingsForm
 *
 * @ingroup plugins_generic_pkpTurnstile
 *
 * @brief Site administrator form for the Turnstile plugin settings.
 */

namespace APP\plugins\generic\pkpTurnstile;

use APP\core\Application;
use APP\plugins\generic\pkpTurnstile\classes\TurnstileConfig;
use APP\plugins\generic\pkpTurnstile\classes\TurnstileKeyCheck;
use APP\template\TemplateManager;
use PKP\form\Form;
use PKP\form\validation\FormValidator;
use PKP\form\validation\FormValidatorCSRF;
use PKP\form\validation\FormValidatorPost;

class TurnstileSettingsForm extends Form
{
    private const PROTECTED_FORM_SETTINGS = [
        TurnstileConfig::SETTING_CAPTCHA_ON_LOGIN,
        TurnstileConfig::SETTING_CAPTCHA_ON_REGISTER,
        TurnstileConfig::SETTING_CAPTCHA_ON_LOST_PASSWORD,
    ];

    /** Field each key check problem is shown on; the others go on the whole form. */
    private const KEY_CHECK_PROBLEM_FIELDS = [
        TurnstileKeyCheck::PROBLEM_SITE_KEY_REFUSED => TurnstileConfig::SETTING_SITE_KEY,
        TurnstileKeyCheck::PROBLEM_DOMAIN => TurnstileConfig::SETTING_SITE_KEY,
        TurnstileKeyCheck::PROBLEM_SECRET_REJECTED => TurnstileConfig::SETTING_SECRET_KEY,
    ];

    private PkpTurnstilePlugin $plugin;

    public function __construct(PkpTurnstilePlugin $plugin)
    {
        $this->plugin = $plugin;
        parent::__construct($plugin->getTemplateResource('settingsForm.tpl'));

        $this->addCheck(new FormValidator($this, TurnstileConfig::SETTING_SITE_KEY, FormValidator::FORM_VALIDATOR_REQUIRED_VALUE, 'plugins.generic.turnstile.settings.siteKeyRequired'));
        // Once a secret is saved, an empty field keeps it.
        if ($this->getSavedSecret() === '') {
            $this->addCheck(new FormValidator($this, TurnstileConfig::SETTING_SECRET_KEY, FormValidator::FORM_VALIDATOR_REQUIRED_VALUE, 'plugins.generic.turnstile.settings.secretKeyRequired'));
        }
        $this->addCheck(new FormValidatorPost($this));
        $this->addCheck(new FormValidatorCSRF($this));
    }

    /**
     * @copydoc Form::initData()
     */
    public function initData()
    {
        $this->_data = [
            TurnstileConfig::SETTING_SITE_KEY => (string) $this->getSavedSetting(TurnstileConfig::SETTING_SITE_KEY),
            // The secret is never sent back to the browser.
            TurnstileConfig::SETTING_SECRET_KEY => '',
            TurnstileConfig::SETTING_ENFORCE_HOSTNAME => (bool) $this->getSavedSetting(TurnstileConfig::SETTING_ENFORCE_HOSTNAME),
        ];
        foreach (self::PROTECTED_FORM_SETTINGS as $settingName) {
            // Every form is protected until the settings are first saved.
            $this->_data[$settingName] = (bool) ($this->getSavedSetting($settingName) ?? true);
        }
    }

    /**
     * @copydoc Form::readInputData()
     */
    public function readInputData()
    {
        $this->readUserVars([...TurnstileConfig::SETTING_NAMES, TurnstileKeyCheck::TOKEN_FIELD, TurnstileKeyCheck::ERROR_FIELD]);
    }

    /**
     * @copydoc Form::validate()
     *
     * Nothing is saved while another captcha is on, or when Cloudflare does
     * not accept the typed keys.
     */
    public function validate($callHooks = true)
    {
        if (!parent::validate($callHooks)) {
            return false;
        }
        $conflictingCaptchas = TurnstileConfig::readConflictingCaptchas();
        if ($conflictingCaptchas) {
            $this->addError('conflict', __('plugins.generic.turnstile.settings.conflictSaveBlocked', ['settings' => implode(', ', $conflictingCaptchas)]));
            return false;
        }

        $secretKey = $this->getTrimmedInput(TurnstileConfig::SETTING_SECRET_KEY);
        if ($secretKey === '') {
            $secretKey = $this->getSavedSecret();
        }
        $request = Application::get()->getRequest();
        $problem = $this->plugin->getKeyCheck()->check(
            $this->getTrimmedInput(TurnstileConfig::SETTING_SITE_KEY),
            $secretKey,
            $this->getData(TurnstileKeyCheck::TOKEN_FIELD),
            $this->getData(TurnstileKeyCheck::ERROR_FIELD),
            $request->getRemoteAddr()
        );
        if ($problem === null) {
            return true;
        }

        $this->addError(
            self::KEY_CHECK_PROBLEM_FIELDS[$problem] ?? 'keyCheck',
            __('plugins.generic.turnstile.settings.keyCheck.' . $problem, ['hostname' => $request->getServerHost(null, false)])
        );
        return false;
    }

    /**
     * @copydoc Form::fetch()
     */
    public function fetch($request, $template = null, $display = false)
    {
        $templateMgr = TemplateManager::getManager($request);

        $templateMgr->assign([
            'pluginName' => $this->plugin->getName(),
            'secretKeySaved' => $this->getSavedSecret() !== '',
            'testKeysSaved' => TurnstileConfig::fromArray([
                TurnstileConfig::SETTING_SECRET_KEY => $this->getSavedSecret(),
            ])->usesTestKeys(),
            'conflictWarnings' => array_map(
                fn ($name) => __('plugins.generic.turnstile.settings.conflict.' . $name),
                TurnstileConfig::readConflictingCaptchas()
            ),
            'keyCheckScriptUrl' => $request->getBaseUrl() . '/' . $this->plugin->getPluginPath() . '/js/turnstileKeyCheck.js',
            'keyCheckConfig' => json_encode([
                'apiUrl' => PkpTurnstilePlugin::API_URL,
                'action' => TurnstileKeyCheck::ACTION,
                'tokenField' => TurnstileKeyCheck::TOKEN_FIELD,
                'errorField' => TurnstileKeyCheck::ERROR_FIELD,
            ], PkpTurnstilePlugin::SCRIPT_JSON_FLAGS),
        ]);

        return parent::fetch($request, $template, $display);
    }

    /**
     * @copydoc Form::execute()
     */
    public function execute(...$functionArgs)
    {
        $this->saveSetting(TurnstileConfig::SETTING_SITE_KEY, $this->getTrimmedInput(TurnstileConfig::SETTING_SITE_KEY), 'string');

        $secretKey = $this->getTrimmedInput(TurnstileConfig::SETTING_SECRET_KEY);
        if ($secretKey !== '') {
            $this->saveSetting(TurnstileConfig::SETTING_SECRET_KEY, $secretKey, 'string');
        }

        foreach ([...self::PROTECTED_FORM_SETTINGS, TurnstileConfig::SETTING_ENFORCE_HOSTNAME] as $settingName) {
            // An unchecked checkbox is not posted, so it reads as false.
            $this->saveSetting($settingName, (bool) $this->getData($settingName), 'bool');
        }

        $this->plugin->setConfig(null);
        parent::execute(...$functionArgs);
    }

    private function getSavedSecret(): string
    {
        return trim((string) $this->getSavedSetting(TurnstileConfig::SETTING_SECRET_KEY));
    }

    private function getTrimmedInput(string $name): string
    {
        return trim((string) $this->getData($name));
    }

    private function getSavedSetting(string $name)
    {
        return $this->plugin->getSetting($this->plugin->getSettingsContextId(), $name);
    }

    private function saveSetting(string $name, $value, string $type): void
    {
        $this->plugin->updateSetting($this->plugin->getSettingsContextId(), $name, $value, $type);
    }
}
