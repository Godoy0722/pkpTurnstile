<?php

/**
 * @file plugins/generic/pkpTurnstile/pages/TurnstileLoginHandler.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileLoginHandler
 *
 * @ingroup plugins_generic_pkpTurnstile
 *
 * @brief Login handler that checks the Turnstile token before any password
 *  check (sign in) or account lookup (lost password).
 */

namespace APP\plugins\generic\pkpTurnstile\pages;

use APP\plugins\generic\pkpTurnstile\classes\TurnstileConfig;
use APP\plugins\generic\pkpTurnstile\PkpTurnstilePlugin;
use APP\template\TemplateManager;
use PKP\config\Config;
use PKP\pages\login\LoginHandler;

class TurnstileLoginHandler extends LoginHandler
{
    /** Core's captcha error message, already translated in every language. */
    public const ERROR_KEY = 'common.captcha.error.missing-input-response';

    private PkpTurnstilePlugin $plugin;

    public function __construct(PkpTurnstilePlugin $plugin)
    {
        $this->plugin = $plugin;
        parent::__construct();
    }

    /**
     * @copydoc LoginHandler::signIn()
     */
    public function signIn($args, $request)
    {
        if ($this->plugin->verifyRequest($request, TurnstileConfig::ACTION_LOGIN)->passed()) {
            return parent::signIn($args, $request);
        }

        // The page core shows after a failed login.
        $this->setupTemplate($request);
        $templateMgr = TemplateManager::getManager($request);

        $templateMgr->assign([
            'username' => $request->getUserVar('username'),
            'remember' => $request->getUserVar('remember'),
            'source' => $request->getUserVar('source'),
            'showRemember' => Config::getVar('general', 'session_lifetime') > 0,
            'error' => self::ERROR_KEY,
            'reason' => null,
        ]);

        $templateMgr->display('frontend/pages/userLogin.tpl');
    }

    /**
     * @copydoc LoginHandler::requestResetPassword()
     */
    public function requestResetPassword($args, $request)
    {
        if ($this->plugin->verifyRequest($request, TurnstileConfig::ACTION_LOST_PASSWORD)->passed()) {
            return parent::requestResetPassword($args, $request);
        }

        $this->setupTemplate($request);
        $templateMgr = TemplateManager::getManager($request);

        $templateMgr->assign([
            'error' => self::ERROR_KEY,
            'reason' => null,
        ]);

        $templateMgr->display('frontend/pages/userLostPassword.tpl');
    }
}
