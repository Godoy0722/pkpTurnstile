<?php

/**
 * @file plugins/generic/pkpTurnstile/tests/TurnstileVerifierTest.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileVerifierTest
 *
 * @brief Tests for the siteverify client and the result object.
 */

namespace APP\plugins\generic\pkpTurnstile\tests;

use APP\plugins\generic\pkpTurnstile\classes\TurnstileResult;
use APP\plugins\generic\pkpTurnstile\classes\TurnstileVerifier;
use GuzzleHttp\Exception\ConnectException;
use GuzzleHttp\Psr7\Request;
use GuzzleHttp\Psr7\Response;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PKP\tests\PKPTestCase;

/**
 * @covers \APP\plugins\generic\pkpTurnstile\classes\TurnstileVerifier
 * @covers \APP\plugins\generic\pkpTurnstile\classes\TurnstileResult
 */
#[CoversClass(TurnstileVerifier::class)]
#[CoversClass(TurnstileResult::class)]
class TurnstileVerifierTest extends PKPTestCase
{
    use ConfigFixture;
    use CloudflareResponseFixture;

    protected function setUp(): void
    {
        parent::setUp();
        $this->history = [];
    }

    public function testPassesWithMatchingAction(): void
    {
        $verifier = $this->makeVerifier([self::cloudflareResponse(self::goodBody())]);
        $result = $verifier->verify('token-123', 'login', '203.0.113.7', 'site.test');
        $this->assertTrue($result->passed());
        $this->assertSame(TurnstileResult::REASON_OK, $result->getReason());
        $this->assertSame([], $result->getErrorCodes());
        $this->assertFalse($result->isServerSideProblem());
    }

    public function testSendsExpectedRequest(): void
    {
        $verifier = $this->makeVerifier([self::cloudflareResponse(self::goodBody())]);
        $verifier->verify('token-123', 'login', '203.0.113.7', 'site.test');

        $this->assertCount(1, $this->history);
        $request = $this->history[0]['request'];
        $this->assertSame('POST', $request->getMethod());
        $this->assertSame('https://challenges.cloudflare.com/turnstile/v0/siteverify', (string) $request->getUri());
        $this->assertSame(['secret' => 'secret-key', 'response' => 'token-123', 'remoteip' => '203.0.113.7'], $this->sentParams());
        $this->assertStringStartsWith('application/x-www-form-urlencoded', $request->getHeaderLine('Content-Type'));
        $this->assertSame(10, $this->history[0]['options']['timeout']);
        $this->assertSame(10, $this->history[0]['options']['connect_timeout']);
    }

    public static function invalidIpProvider(): array
    {
        return ['null' => [null], 'empty' => [''], 'text' => ['not-an-ip'], 'out of range' => ['999.1.1.1']];
    }

    /**
     * @dataProvider invalidIpProvider
     */
    #[DataProvider('invalidIpProvider')]
    public function testOmitsRemoteIpWhenInvalid(?string $ip): void
    {
        $result = $this->makeVerifier([self::cloudflareResponse(self::goodBody())])->verify('token-123', 'login', $ip, 'site.test');
        $this->assertArrayNotHasKey('remoteip', $this->sentParams());
        $this->assertTrue($result->passed());
    }

    public function testAcceptsIpv6RemoteIp(): void
    {
        $this->makeVerifier([self::cloudflareResponse(self::goodBody())])->verify('token-123', 'login', '2001:db8::1', 'site.test');
        $this->assertSame('2001:db8::1', $this->sentParams()['remoteip']);
    }

    public static function missingTokenProvider(): array
    {
        return [
            'null' => [null],
            'empty' => [''],
            'whitespace' => ['   '],
            'array' => [['x']],
            'int' => [123],
            'false' => [false],
        ];
    }

    /**
     * @dataProvider missingTokenProvider
     */
    #[DataProvider('missingTokenProvider')]
    public function testMissingTokenMakesNoHttpCall($token): void
    {
        $result = $this->makeVerifier([])->verify($token, 'login', '203.0.113.7', 'site.test');
        $this->assertFalse($result->passed());
        $this->assertSame(TurnstileResult::REASON_MISSING_TOKEN, $result->getReason());
        $this->assertCount(0, $this->history);
    }

    public function testNotConfiguredMakesNoHttpCall(): void
    {
        $verifier = $this->makeVerifier([], self::makeConfig(['secretKey' => '']));
        $result = $verifier->verify('token-123', 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_NOT_CONFIGURED, $result->getReason());
        $this->assertTrue($result->isServerSideProblem());
        $this->assertCount(0, $this->history);
    }






    public static function cloudflareErrorProvider(): array
    {
        return [
            'timeout-or-duplicate' => ['timeout-or-duplicate', false],
            'invalid-input-response' => ['invalid-input-response', false],
            'missing-input-response' => ['missing-input-response', false],
            'invalid-input-secret' => ['invalid-input-secret', true],
            'missing-input-secret' => ['missing-input-secret', true],
            'bad-request' => ['bad-request', true],
            'internal-error' => ['internal-error', true],
        ];
    }

    /**
     * @dataProvider cloudflareErrorProvider
     */
    #[DataProvider('cloudflareErrorProvider')]
    public function testUnsuccessfulResponseKeepsErrorCodes(string $code, bool $serverSide): void
    {
        $result = $this->verifyBody(['success' => false, 'error-codes' => [$code]]);
        $this->assertSame(TurnstileResult::REASON_NOT_SUCCESS, $result->getReason());
        $this->assertSame([$code], $result->getErrorCodes());
        $this->assertSame($serverSide, $result->isServerSideProblem());
    }

    public function testUnsuccessfulWithoutErrorCodes(): void
    {
        $result = $this->verifyBody(['success' => false]);
        $this->assertSame(TurnstileResult::REASON_NOT_SUCCESS, $result->getReason());
        $this->assertSame([], $result->getErrorCodes());
    }

    public function testPassedResultHasNoErrorCodes(): void
    {
        $result = $this->verifyBody(self::goodBody(['error-codes' => ['x']]));
        $this->assertTrue($result->passed());
        $this->assertSame([], $result->getErrorCodes());
    }

    public function testNonArrayErrorCodesAreIgnored(): void
    {
        $result = $this->verifyBody(['success' => false, 'error-codes' => 'bad-request']);
        $this->assertSame([], $result->getErrorCodes());
    }

    public function testSuccessAsStringIsRejected(): void
    {
        $result = $this->verifyBody(self::goodBody(['success' => 'true']));
        $this->assertSame(TurnstileResult::REASON_NOT_SUCCESS, $result->getReason());
    }

    public function testActionMismatch(): void
    {
        $result = $this->verifyBody(self::goodBody(['action' => 'register']));
        $this->assertSame(TurnstileResult::REASON_ACTION_MISMATCH, $result->getReason());
    }

    public function testMissingActionIsMismatch(): void
    {
        $body = self::goodBody();
        unset($body['action']);
        $this->assertSame(TurnstileResult::REASON_ACTION_MISMATCH, $this->verifyBody($body)->getReason());
    }

    public function testActionCaseMatters(): void
    {
        $this->assertSame(TurnstileResult::REASON_ACTION_MISMATCH, $this->verifyBody(self::goodBody(['action' => 'Login']))->getReason());
    }

    public function testHostnameMismatchWhenEnforced(): void
    {
        $result = $this->verifyBody(self::goodBody(['hostname' => 'evil.test']), ['enforceHostname' => true]);
        $this->assertSame(TurnstileResult::REASON_HOSTNAME_MISMATCH, $result->getReason());
    }

    public function testHostnameIgnoredWhenNotEnforced(): void
    {
        $this->assertTrue($this->verifyBody(self::goodBody(['hostname' => 'evil.test']))->passed());
    }

    public function testHostnameComparisonIsCaseInsensitive(): void
    {
        $this->assertTrue($this->verifyBody(self::goodBody(['hostname' => 'Site.TEST']), ['enforceHostname' => true])->passed());
    }

    public function testMissingHostnameWhenEnforced(): void
    {
        $body = self::goodBody();
        unset($body['hostname']);
        $result = $this->verifyBody($body, ['enforceHostname' => true]);
        $this->assertSame(TurnstileResult::REASON_HOSTNAME_MISMATCH, $result->getReason());
    }

    public function testEmptyExpectedHostnameFailsWhenEnforced(): void
    {
        $body = self::goodBody();
        unset($body['hostname']);
        $verifier = $this->makeVerifier([self::cloudflareResponse($body)], self::makeConfig(['enforceHostname' => true]));
        $result = $verifier->verify('token-123', 'login', null, null);
        $this->assertSame(TurnstileResult::REASON_HOSTNAME_MISMATCH, $result->getReason());
    }





    public function testTokenLongerThan2048IsMissingToken(): void
    {
        $result = $this->makeVerifier([])->verify(str_repeat('a', 2049), 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_MISSING_TOKEN, $result->getReason());
        $this->assertCount(0, $this->history);

        $result = $this->makeVerifier([self::cloudflareResponse(self::goodBody())])->verify(str_repeat('a', 2048), 'login', null, 'site.test');
        $this->assertTrue($result->passed());
        $this->assertSame(str_repeat('a', 2048), $this->sentParams()['response']);
    }

    public function testTestSecretSkipsActionAndHostname(): void
    {
        // What Cloudflare answers for a test secret: no action, hostname example.com.
        $config = self::makeConfig(['secretKey' => '1x0000000000000000000000000000000AA', 'enforceHostname' => true]);
        $verifier = $this->makeVerifier([self::cloudflareResponse(['success' => true, 'hostname' => 'example.com'])], $config);
        $this->assertTrue($verifier->verify('XXXX.DUMMY.TOKEN.XXXX', 'login', null, 'site.test')->passed());
    }

    public function testRealSecretWithoutActionIsMismatch(): void
    {
        $verifier = $this->makeVerifier([self::cloudflareResponse(['success' => true, 'hostname' => 'site.test'])]);
        $this->assertSame(TurnstileResult::REASON_ACTION_MISMATCH, $verifier->verify('token-123', 'login', null, 'site.test')->getReason());
    }

    public function testTestSecretStillRequiresSuccess(): void
    {
        $config = self::makeConfig(['secretKey' => '1x0000000000000000000000000000000AA']);
        $verifier = $this->makeVerifier([self::cloudflareResponse(['success' => false, 'error-codes' => ['invalid-input-response']])], $config);
        $this->assertSame(TurnstileResult::REASON_NOT_SUCCESS, $verifier->verify('forged', 'login', null, 'site.test')->getReason());
    }

    public function testInternalErrorIsServerSideProblem(): void
    {
        $this->assertTrue($this->verifyBody(['success' => false, 'error-codes' => ['internal-error']])->isServerSideProblem());
    }

    public function testHttp500IsHttpError(): void
    {
        $result = $this->makeVerifier([new Response(500)])->verify('token-123', 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_HTTP_ERROR, $result->getReason());
        $this->assertTrue($result->isServerSideProblem());
    }

    /** Cloudflare answers a wrong secret with HTTP 400 and the usual JSON body. */
    public function testHttp400WithCloudflareBodyIsNotSuccess(): void
    {
        $result = $this->makeVerifier([self::cloudflareResponse(['success' => false, 'error-codes' => ['invalid-input-secret'], 'messages' => []], 400)])
            ->verify('token-123', 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_NOT_SUCCESS, $result->getReason());
        $this->assertSame(['invalid-input-secret'], $result->getErrorCodes());
        $this->assertTrue($result->isServerSideProblem());
    }

    public function testHttp400WithoutCloudflareBodyIsMalformed(): void
    {
        $result = $this->makeVerifier([new Response(400, [], '<html>Bad Request')])->verify('token-123', 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_MALFORMED_RESPONSE, $result->getReason());
    }

    public function testHttp400WithSuccessBodyIsNotSuccess(): void
    {
        $result = $this->makeVerifier([self::cloudflareResponse(self::goodBody(), 400)])->verify('token-123', 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_NOT_SUCCESS, $result->getReason());
    }

    public function testHttp500WithSuccessBodyIsHttpError(): void
    {
        $result = $this->makeVerifier([self::cloudflareResponse(self::goodBody(), 500)])->verify('token-123', 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_HTTP_ERROR, $result->getReason());
    }

    public function testConnectExceptionIsHttpError(): void
    {
        $result = $this->makeVerifier([new ConnectException('down', new Request('POST', 'x'))])->verify('token-123', 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_HTTP_ERROR, $result->getReason());
    }

    public function testNonJsonBodyIsMalformed(): void
    {
        $result = $this->makeVerifier([new Response(200, [], '<html>oops')])->verify('token-123', 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_MALFORMED_RESPONSE, $result->getReason());
        $this->assertTrue($result->isServerSideProblem());
    }

    public static function scalarJsonProvider(): array
    {
        return ['true' => ['true'], 'string' => ['"ok"'], 'empty list' => ['[]'], 'list' => ['[1,2]'], 'empty body' => ['']];
    }

    /**
     * @dataProvider scalarJsonProvider
     */
    #[DataProvider('scalarJsonProvider')]
    public function testJsonScalarOrListIsMalformed(string $body): void
    {
        $result = $this->makeVerifier([new Response(200, [], $body)])->verify('token-123', 'login', null, 'site.test');
        $this->assertSame(TurnstileResult::REASON_MALFORMED_RESPONSE, $result->getReason());
    }

    public function testEachVerifyCallMakesOneRequest(): void
    {
        $verifier = $this->makeVerifier([self::cloudflareResponse(self::goodBody()), self::cloudflareResponse(self::goodBody())]);
        $verifier->verify('token-1', 'login', null, 'site.test');
        $verifier->verify('token-2', 'login', null, 'site.test');
        $this->assertCount(2, $this->history);
    }

    public function testFailResultCarriesErrorCodes(): void
    {
        $result = TurnstileResult::fail(TurnstileResult::REASON_NOT_SUCCESS, ['x']);
        $this->assertFalse($result->passed());
        $this->assertSame(['x'], $result->getErrorCodes());
    }

    private function verifyBody(array $body, array $settings = []): TurnstileResult
    {
        $verifier = $this->makeVerifier([self::cloudflareResponse($body)], self::makeConfig($settings));
        return $verifier->verify('token-123', 'login', '203.0.113.7', 'site.test');
    }
}
