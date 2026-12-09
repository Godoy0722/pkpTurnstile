<?php

/**
 * @file plugins/generic/pkpTurnstile/classes/TurnstileVerifier.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileVerifier
 *
 * @ingroup plugins_generic_pkpTurnstile
 *
 * @brief Verifies a Turnstile token with Cloudflare's siteverify endpoint.
 */

namespace APP\plugins\generic\pkpTurnstile\classes;

use GuzzleHttp\ClientInterface;
use GuzzleHttp\Exception\GuzzleException;

final class TurnstileVerifier
{
    public const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
    public const TIMEOUT_SECONDS = 10;
    /** Cloudflare's documented maximum token length. */
    public const MAX_TOKEN_LENGTH = 2048;

    private ClientInterface $httpClient;
    private TurnstileConfig $config;

    public function __construct(ClientInterface $httpClient, TurnstileConfig $config)
    {
        $this->httpClient = $httpClient;
        $this->config = $config;
    }

    /**
     * Verify a token. With several problems, the first check that fails is reported.
     *
     * @param mixed $token posted token; not typed because request vars may be arrays
     * @param string $expectedAction action the token must have been created for
     * @param ?string $remoteIp visitor IP, sent only when valid
     * @param ?string $expectedHostname this site's host without port
     */
    public function verify($token, string $expectedAction, ?string $remoteIp, ?string $expectedHostname): TurnstileResult
    {
        $token = is_string($token) ? trim($token) : '';
        if ($token === '' || strlen($token) > self::MAX_TOKEN_LENGTH) {
            return TurnstileResult::fail(TurnstileResult::REASON_MISSING_TOKEN);
        }
        if ($this->config->getSecretKey() === '') {
            return TurnstileResult::fail(TurnstileResult::REASON_NOT_CONFIGURED);
        }

        $postFields = ['secret' => $this->config->getSecretKey(), 'response' => $token];
        if ($remoteIp !== null && filter_var($remoteIp, FILTER_VALIDATE_IP) !== false) {
            $postFields['remoteip'] = $remoteIp;
        }

        try {
            $response = $this->httpClient->request('POST', self::VERIFY_URL, [
                'form_params' => $postFields,
                'timeout' => self::TIMEOUT_SECONDS,
                'connect_timeout' => self::TIMEOUT_SECONDS,
                'http_errors' => false,
            ]);
        } catch (GuzzleException $e) {
            return TurnstileResult::fail(TurnstileResult::REASON_HTTP_ERROR);
        }

        // Cloudflare answers with a JSON object: HTTP 200, or 400 for bad input such as a wrong secret.
        $status = $response->getStatusCode();
        if ($status !== 200 && $status !== 400) {
            return TurnstileResult::fail(TurnstileResult::REASON_HTTP_ERROR);
        }
        $body = json_decode((string) $response->getBody(), true);
        if (!is_array($body) || !array_filter(array_keys($body), 'is_string')) {
            return TurnstileResult::fail(TurnstileResult::REASON_MALFORMED_RESPONSE);
        }

        $errorCodes = is_array($body['error-codes'] ?? null) ? array_values(array_filter($body['error-codes'], 'is_string')) : [];

        if ($status !== 200 || ($body['success'] ?? null) !== true) {
            return TurnstileResult::fail(TurnstileResult::REASON_NOT_SUCCESS, $errorCodes);
        }
        // Test secrets accept any token, so checking the action and hostname would protect nothing.
        if ($this->config->usesTestKeys()) {
            return TurnstileResult::pass();
        }
        if (($body['action'] ?? null) !== $expectedAction) {
            return TurnstileResult::fail(TurnstileResult::REASON_ACTION_MISMATCH, $errorCodes);
        }
        if ($this->config->enforcesHostname()) {
            $hostname = is_string($body['hostname'] ?? null) ? $body['hostname'] : '';
            if ($hostname === '' || strcasecmp($hostname, (string) $expectedHostname) !== 0) {
                return TurnstileResult::fail(TurnstileResult::REASON_HOSTNAME_MISMATCH, $errorCodes);
            }
        }

        return TurnstileResult::pass();
    }
}
