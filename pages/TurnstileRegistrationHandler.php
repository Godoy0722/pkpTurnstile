<?php

/**
 * @file plugins/generic/pkpTurnstile/pages/TurnstileRegistrationHandler.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileRegistrationHandler
 *
 * @ingroup plugins_generic_pkpTurnstile
 *
 * @brief Registration handler that checks the Turnstile token before the
 *  form's own checks, so a request without a token cannot find out which
 *  email addresses or usernames are registered.
 */

namespace APP\plugins\generic\pkpTurnstile\pages;

use APP\plugins\generic\pkpTurnstile\classes\TurnstileConfig;
use APP\plugins\generic\pkpTurnstile\PkpTurnstilePlugin;
use PKP\config\Config;
use PKP\core\PKPRequest;
use PKP\pages\user\RegistrationHandler;
use PKP\security\Validation;
use PKP\user\form\RegistrationForm;

class TurnstileRegistrationHandler extends RegistrationHandler
{
    private PkpTurnstilePlugin $plugin;

    public function __construct(PkpTurnstilePlugin $plugin)
    {
        $this->plugin = $plugin;
        parent::__construct();
    }

    /**
     * @copydoc RegistrationHandler::register()
     *
     * @param PKPRequest $request
     */
    public function register($args, $request)
    {
        if (!$this->isSubmittedWithoutValidToken($request)) {
            return parent::register($args, $request);
        }

        $this->validate(null, $request);
        $this->setupTemplate($request);

        $registrationForm = new RegistrationForm($request->getSite());
        // Keep what the visitor typed, without running the form's own checks.
        $registrationForm->readInputData();
        $registrationForm->addError(PkpTurnstilePlugin::TOKEN_FIELD, __(TurnstileLoginHandler::ERROR_KEY));

        return $registrationForm->display($request);
    }

    /**
     * Requests core answers without the form (not a POST, already logged in,
     * redirect to HTTPS) are left to core.
     */
    private function isSubmittedWithoutValidToken(PKPRequest $request): bool
    {
        if (!$request->isPost() || Validation::isLoggedIn()) {
            return false;
        }

        if (Config::getVar('security', 'force_login_ssl') && $request->getProtocol() != 'https') {
            return false;
        }

        return !$this->plugin->verifyRequest($request, TurnstileConfig::ACTION_REGISTER)->passed();
    }
}
