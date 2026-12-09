<?php

/**
 * @file plugins/generic/pkpTurnstile/tests/TurnstileConfigTest.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileConfigTest
 *
 * @brief Tests for the plugin settings value object.
 */

namespace APP\plugins\generic\pkpTurnstile\tests;

use APP\plugins\generic\pkpTurnstile\classes\TurnstileConfig;
use APP\plugins\generic\pkpTurnstile\PkpTurnstilePlugin;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PKP\tests\PKPTestCase;

/**
 * @covers \APP\plugins\generic\pkpTurnstile\classes\TurnstileConfig
 */
#[CoversClass(TurnstileConfig::class)]
class TurnstileConfigTest extends PKPTestCase
{
    use ConfigFixture;

    protected function getMockedDAOs(): array
    {
        return [...parent::getMockedDAOs(), 'PluginSettingsDAO'];
    }

    protected function setUp(): void
    {
        parent::setUp();
        $this->mockRecaptchaV3Plugin(false);
    }

    private const ALL_ACTIONS = [
        TurnstileConfig::ACTION_LOGIN,
        TurnstileConfig::ACTION_REGISTER,
        TurnstileConfig::ACTION_LOST_PASSWORD,
    ];

    public function testActiveWithValidSettings(): void
    {
        $config = TurnstileConfig::fromArray(self::validSettings());
        $this->assertTrue($config->isActive());
        $this->assertSame('site-key', $config->getSiteKey());
        $this->assertSame('secret-key', $config->getSecretKey());
    }

    public static function emptyKeyProvider(): array
    {
        return [
            'empty string' => [''],
            'whitespace' => ['   '],
            'missing' => [null],
        ];
    }

    /**
     * @dataProvider emptyKeyProvider
     */
    #[DataProvider('emptyKeyProvider')]
    public function testInactiveWhenSiteKeyEmpty(?string $siteKey): void
    {
        $config = self::makeConfig([TurnstileConfig::SETTING_SITE_KEY => $siteKey]);
        $this->assertFalse($config->isActive());
    }

    /**
     * @dataProvider emptyKeyProvider
     */
    #[DataProvider('emptyKeyProvider')]
    public function testInactiveWhenSecretKeyEmpty(?string $secretKey): void
    {
        $config = self::makeConfig([TurnstileConfig::SETTING_SECRET_KEY => $secretKey]);
        $this->assertFalse($config->isActive());
    }

    public function testKeysAreTrimmed(): void
    {
        $config = self::makeConfig([
            TurnstileConfig::SETTING_SITE_KEY => '  site-key  ',
            TurnstileConfig::SETTING_SECRET_KEY => "\tsecret-key\n",
        ]);
        $this->assertSame('site-key', $config->getSiteKey());
        $this->assertSame('secret-key', $config->getSecretKey());
    }

    /**
     * Neither core captcha can run together with the plugin.
     *
     * @dataProvider coreCaptchaProvider
     */
    #[DataProvider('coreCaptchaProvider')]
    public function testInactiveWhenACoreCaptchaIsAlsoEnabled(array $coreCaptchas): void
    {
        $config = TurnstileConfig::fromArray(self::validSettings(), $coreCaptchas);
        $this->assertFalse($config->isActive());
        $this->assertSame($coreCaptchas, $config->getConflictingCaptchas());
        foreach (self::ALL_ACTIONS as $action) {
            $this->assertFalse($config->isProtected($action), $action);
        }
    }

    public function testEmptySettingsAreInactive(): void
    {
        $config = TurnstileConfig::fromArray([]);
        $this->assertFalse($config->isActive());
        foreach (self::ALL_ACTIONS as $action) {
            $this->assertFalse($config->isProtected($action), $action);
        }
    }

    public static function toggleProvider(): array
    {
        return [
            'bool true' => [true, true],
            'int 1' => [1, true],
            'string 1' => ['1', true],
            'bool false' => [false, false],
            'int 0' => [0, false],
            'string 0' => ['0', false],
            'empty string' => ['', false],
            'null' => [null, false],
            'garbage' => ['banana', false],
            'array' => [[], false],
        ];
    }

    /**
     * @dataProvider toggleProvider
     */
    #[DataProvider('toggleProvider')]
    public function testToggleParsing($value, bool $expected): void
    {
        $settings = self::validSettings();
        $settings[TurnstileConfig::SETTING_CAPTCHA_ON_LOGIN] = $value;
        $config = TurnstileConfig::fromArray($settings);
        $this->assertSame($expected, $config->isProtected(TurnstileConfig::ACTION_LOGIN));
    }

    public static function perActionProvider(): array
    {
        return [
            'login off' => [TurnstileConfig::SETTING_CAPTCHA_ON_LOGIN, TurnstileConfig::ACTION_LOGIN],
            'register off' => [TurnstileConfig::SETTING_CAPTCHA_ON_REGISTER, TurnstileConfig::ACTION_REGISTER],
            'lost password off' => [TurnstileConfig::SETTING_CAPTCHA_ON_LOST_PASSWORD, TurnstileConfig::ACTION_LOST_PASSWORD],
        ];
    }

    /**
     * @dataProvider perActionProvider
     */
    #[DataProvider('perActionProvider')]
    public function testIsProtectedPerAction(string $setting, string $disabledAction): void
    {
        $config = self::makeConfig([$setting => false]);
        foreach (self::ALL_ACTIONS as $action) {
            $this->assertSame($action !== $disabledAction, $config->isProtected($action), $action);
        }
    }

    public function testMissingToggleMeansOff(): void
    {
        $config = self::makeConfig([TurnstileConfig::SETTING_CAPTCHA_ON_LOST_PASSWORD => null]);
        $this->assertFalse($config->isProtected(TurnstileConfig::ACTION_LOST_PASSWORD));
    }

    public function testIsProtectedUnknownAction(): void
    {
        $config = self::makeConfig();
        $this->assertFalse($config->isProtected('submit'));
        $this->assertFalse($config->isProtected(''));
    }

    public function testEnforceHostnameParsing(): void
    {
        $this->assertTrue(self::makeConfig([TurnstileConfig::SETTING_ENFORCE_HOSTNAME => true])->enforcesHostname());
        $this->assertFalse(self::makeConfig()->enforcesHostname());
    }

    public function testFromPluginReadsSiteContextSettings(): void
    {
        $plugin = $this->mockPlugin(self::validSettings());
        $plugin->expects($this->exactly(count(TurnstileConfig::SETTING_NAMES)))->method('getSetting');
        $config = $this->withCoreCaptchas([], fn () => TurnstileConfig::fromPlugin($plugin));
        $this->assertTrue($config->isActive());
    }

    /**
     * @dataProvider coreCaptchaProvider
     */
    #[DataProvider('coreCaptchaProvider')]
    public function testFromPluginReadsCoreCaptchaSwitches(array $coreCaptchas): void
    {
        $plugin = $this->mockPlugin(self::validSettings());
        $config = $this->withCoreCaptchas($coreCaptchas, fn () => TurnstileConfig::fromPlugin($plugin));
        $this->assertSame($coreCaptchas, $config->getConflictingCaptchas());
        $this->assertFalse($config->isActive());
    }

    public function testFromPluginActiveWhenNoCoreCaptchaIsOn(): void
    {
        $plugin = $this->mockPlugin(self::validSettings());
        $config = $this->withCoreCaptchas([], fn () => TurnstileConfig::fromPlugin($plugin));
        $this->assertSame([], $config->getConflictingCaptchas());
        $this->assertTrue($config->isActive());
    }

    public function testInactiveWhenRecaptchaV3PluginEnabled(): void
    {
        $config = TurnstileConfig::fromArray(self::validSettings(), [TurnstileConfig::RECAPTCHA_V3_PLUGIN]);
        $this->assertFalse($config->isActive());
        $this->assertSame(['recaptchaV3'], $config->getConflictingCaptchas());
        foreach (self::ALL_ACTIONS as $action) {
            $this->assertFalse($config->isProtected($action), $action);
        }
    }

    public function testReadConflictingCaptchasReadsRecaptchaV3Enabled(): void
    {
        $this->mockRecaptchaV3Plugin(true);
        $this->assertSame(['recaptchaV3'], $this->withCoreCaptchas([], fn () => TurnstileConfig::readConflictingCaptchas()));
        $this->assertSame(['recaptcha', 'recaptchaV3'], $this->withCoreCaptchas(['recaptcha'], fn () => TurnstileConfig::readConflictingCaptchas()));
        $this->mockRecaptchaV3Plugin(false);
        $this->assertSame([], $this->withCoreCaptchas([], fn () => TurnstileConfig::readConflictingCaptchas()));
    }

    public function testFromPluginIsInactiveWhileRecaptchaV3PluginEnabled(): void
    {
        $this->mockRecaptchaV3Plugin(true);
        $config = $this->withCoreCaptchas([], fn () => TurnstileConfig::fromPlugin($this->mockPlugin(self::validSettings())));
        $this->assertSame(['recaptchaV3'], $config->getConflictingCaptchas());
        $this->assertFalse($config->isActive());
    }

    public static function secretKeyProvider(): array
    {
        return [
            'always passes' => ['1x0000000000000000000000000000000AA', true],
            'always fails' => ['2x0000000000000000000000000000000AA', true],
            'token spent' => ['3x0000000000000000000000000000000AA', true],
            'padded' => [' 1x0000000000000000000000000000000AA ', true],
            'near match' => ['1x0000000000000000000000000000000AB', false],
            'lowercase' => ['1x0000000000000000000000000000000aa', false],
            'real secret' => ['secret-key', false],
            'empty' => ['', false],
        ];
    }

    /**
     * @dataProvider secretKeyProvider
     */
    #[DataProvider('secretKeyProvider')]
    public function testUsesTestKeysOnlyForExactTestSecrets(string $secret, bool $expected): void
    {
        $this->assertSame($expected, self::makeConfig([TurnstileConfig::SETTING_SECRET_KEY => $secret])->usesTestKeys());
    }

    private function mockPlugin(array $settings): PkpTurnstilePlugin
    {
        $plugin = $this->createMock(PkpTurnstilePlugin::class);
        $plugin->method('getSettingsContextId')->willReturn(0);
        $plugin->method('getSetting')->willReturnCallback(function ($contextId, $name) use ($settings) {
            $this->assertSame(0, $contextId);
            return $settings[$name] ?? null;
        });
        return $plugin;
    }
}
