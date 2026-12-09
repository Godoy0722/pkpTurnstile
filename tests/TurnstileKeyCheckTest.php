<?php

/**
 * @file plugins/generic/pkpTurnstile/tests/TurnstileKeyCheckTest.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileKeyCheckTest
 *
 * @brief Tests for the check of the keys typed in the settings form.
 */

namespace APP\plugins\generic\pkpTurnstile\tests;

use APP\plugins\generic\pkpTurnstile\classes\TurnstileKeyCheck;
use GuzzleHttp\Exception\ConnectException;
use GuzzleHttp\Psr7\Request;
use GuzzleHttp\Psr7\Response;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PKP\tests\PKPTestCase;

/**
 * @covers \APP\plugins\generic\pkpTurnstile\classes\TurnstileKeyCheck
 */
#[CoversClass(TurnstileKeyCheck::class)]
class TurnstileKeyCheckTest extends PKPTestCase
{
    use ConfigFixture;
    use CloudflareResponseFixture;

    public function testGoodKeysPass(): void
    {
        $this->assertNull($this->check([self::cloudflareResponse(self::goodBody(['action' => TurnstileKeyCheck::ACTION]))]));
    }

    public function testSendsTypedSecretTokenAndIp(): void
    {
        $this->check([self::cloudflareResponse(self::goodBody(['action' => TurnstileKeyCheck::ACTION]))], 'typed-secret', ' tok ');
        $this->assertSame(['secret' => 'typed-secret', 'response' => 'tok', 'remoteip' => '198.51.100.1'], $this->sentParams());
    }

    public function testHostnameIsNotCompared(): void
    {
        $this->assertNull($this->check([self::cloudflareResponse(self::goodBody(['action' => TurnstileKeyCheck::ACTION, 'hostname' => 'other.test']))]));
    }

    public function testTestKeysPass(): void
    {
        // Cloudflare's answer for a test secret: no action, hostname example.com.
        $this->assertNull($this->check([self::cloudflareResponse(['success' => true, 'hostname' => 'example.com'])], '1x0000000000000000000000000000000AA'));
    }

    public static function browserErrorProvider(): array
    {
        return [
            'site key refused by Cloudflare' => ['invalid-site-key', 'siteKeyRefused'],
            'domain not on the widget' => ['domain', 'domain'],
            'Cloudflare unreachable from the browser' => ['unreachable', 'browserUnreachable'],
            'unknown browser error' => ['something-else', 'browserUnreachable'],
        ];
    }

    /**
     * @dataProvider browserErrorProvider
     */
    #[DataProvider('browserErrorProvider')]
    public function testBrowserErrorsAreReportedWithoutCallingCloudflare(string $browserError, string $expected): void
    {
        $this->assertSame($expected, $this->check([], 'secret', '', $browserError));
        $this->assertSame([], $this->history);
    }

    public function testMissingTokenCannotBeChecked(): void
    {
        $this->assertSame('browserUnreachable', $this->check([], 'secret', ''));
        $this->assertSame([], $this->history);
    }

    public static function cloudflareAnswerProvider(): array
    {
        return [
            'token from another widget' => [['success' => false, 'error-codes' => ['invalid-input-response']], 'secretRejected'],
            'invalid secret' => [['success' => false, 'error-codes' => ['invalid-input-secret']], 'secretRejected'],
            'missing secret' => [['success' => false, 'error-codes' => ['missing-input-secret']], 'secretRejected'],
            'bad request' => [['success' => false, 'error-codes' => ['bad-request']], 'secretRejected'],
            'token expired or reused' => [['success' => false, 'error-codes' => ['timeout-or-duplicate']], 'expired'],
            'Cloudflare internal error' => [['success' => false, 'error-codes' => ['internal-error']], 'serverUnreachable'],
            'no action' => [['success' => true, 'hostname' => 'site.test'], 'secretRejected'],
            'another action' => [['success' => true, 'action' => 'login', 'hostname' => 'site.test'], 'secretRejected'],
        ];
    }

    /**
     * @dataProvider cloudflareAnswerProvider
     */
    #[DataProvider('cloudflareAnswerProvider')]
    public function testCloudflareAnswers(array $body, string $expected): void
    {
        $this->assertSame($expected, $this->check([self::cloudflareResponse($body)]));
    }

    public function testWrongSecretAnsweredWithHttp400IsRejected(): void
    {
        $this->assertSame(
            TurnstileKeyCheck::PROBLEM_SECRET_REJECTED,
            $this->check([self::cloudflareResponse(['success' => false, 'error-codes' => ['invalid-input-secret'], 'messages' => []], 400)])
        );
    }

    public function testServerCannotReachCloudflare(): void
    {
        $this->assertSame('serverUnreachable', $this->check([new ConnectException('down', new Request('POST', 'x'))]));
    }

    public function testServerGetsUnusableAnswer(): void
    {
        $this->assertSame('serverUnreachable', $this->check([new Response(200, [], 'not json')]));
    }

    public function testEmptySecretIsRejectedWithoutCallingCloudflare(): void
    {
        $this->assertSame('secretRejected', $this->check([], '', 'tok'));
        $this->assertSame([], $this->history);
    }

    private function check(array $queue, string $secret = 'secret', string $token = 'tok', string $browserError = ''): ?string
    {
        $keyCheck = new TurnstileKeyCheck($this->makeHttpClient($queue));
        return $keyCheck->check('site-key', $secret, $token, $browserError, '198.51.100.1');
    }
}
