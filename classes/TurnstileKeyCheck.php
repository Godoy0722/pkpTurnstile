<?php

/**
 * @file plugins/generic/pkpTurnstile/classes/TurnstileKeyCheck.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileKeyCheck
 *
 * @ingroup plugins_generic_pkpTurnstile
 *
 * @brief Checks the keys typed in the settings form before they are saved,
 *  so a mistake cannot block every login. The browser gets a token with the
 *  typed site key, and the server verifies it with the typed secret.
 */

namespace APP\plugins\generic\pkpTurnstile\classes;

use GuzzleHttp\ClientInterface;

class TurnstileKeyCheck
{
    public const ACTION = 'admin_settings';

    /** Settings form fields with the browser's token, or its error when there is none. */
    public const TOKEN_FIELD = 'keyCheckToken';
    public const ERROR_FIELD = 'keyCheckError';

    /** Browser errors (js/turnstileKeyCheck.js) => problem; any other error means unreachable. */
    private const PROBLEMS_BY_BROWSER_ERROR = [
        'invalid-site-key' => self::PROBLEM_SITE_KEY_REFUSED,
        'domain' => self::PROBLEM_DOMAIN,
    ];

    /** Problems; each has a message plugins.generic.turnstile.settings.keyCheck.<problem>. */
    public const PROBLEM_SITE_KEY_REFUSED = 'siteKeyRefused';
    public const PROBLEM_SECRET_REJECTED = 'secretRejected';
    public const PROBLEM_DOMAIN = 'domain';
    public const PROBLEM_EXPIRED = 'expired';
    public const PROBLEM_BROWSER_UNREACHABLE = 'browserUnreachable';
    public const PROBLEM_SERVER_UNREACHABLE = 'serverUnreachable';

    private ClientInterface $httpClient;

    public function __construct(ClientInterface $httpClient)
    {
        $this->httpClient = $httpClient;
    }

    /**
     * @param string $siteKey the typed site key
     * @param string $secretKey the typed secret key, or the saved one when the field was left empty
     * @param mixed $token the token the browser got for the site key
     * @param mixed $browserError what went wrong in the browser, when there is no token
     *
     * @return string|null one of the PROBLEM_* constants, or null when the keys work
     */
    public function check(string $siteKey, string $secretKey, $token, $browserError, ?string $remoteIp): ?string
    {
        if (is_string($browserError) && $browserError !== '') {
            return self::PROBLEMS_BY_BROWSER_ERROR[$browserError] ?? self::PROBLEM_BROWSER_UNREACHABLE;
        }
        if (!is_string($token) || trim($token) === '') {
            return self::PROBLEM_BROWSER_UNREACHABLE;
        }
        if (trim($secretKey) === '') {
            return self::PROBLEM_SECRET_REJECTED;
        }

        // Only the keys are checked, so the hostname is not compared.
        $config = TurnstileConfig::fromArray([
            TurnstileConfig::SETTING_SITE_KEY => $siteKey,
            TurnstileConfig::SETTING_SECRET_KEY => $secretKey,
            TurnstileConfig::SETTING_ENFORCE_HOSTNAME => false,
        ]);
        $result = (new TurnstileVerifier($this->httpClient, $config))->verify($token, self::ACTION, $remoteIp, null);

        switch ($result->getReason()) {
            case TurnstileResult::REASON_OK:
                return null;
            case TurnstileResult::REASON_HTTP_ERROR:
            case TurnstileResult::REASON_MALFORMED_RESPONSE:
                return self::PROBLEM_SERVER_UNREACHABLE;
        }
        $errorCodes = $result->getErrorCodes();
        if (in_array('internal-error', $errorCodes, true)) {
            return self::PROBLEM_SERVER_UNREACHABLE;
        }
        if (in_array('timeout-or-duplicate', $errorCodes, true)) {
            return self::PROBLEM_EXPIRED;
        }
        // A wrong secret, a token from another widget, or an answer for another action.
        return self::PROBLEM_SECRET_REJECTED;
    }
}
