<?php

/**
 * @file plugins/generic/pkpTurnstile/tests/TurnstileSettingsFormTest.php
 *
 * Copyright (c) 2026 Simon Fraser University
 * Copyright (c) 2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class TurnstileSettingsFormTest
 *
 * @brief Tests for the site admin settings form.
 */

namespace APP\plugins\generic\pkpTurnstile\tests;

use APP\core\Application;
use APP\plugins\generic\pkpTurnstile\classes\TurnstileConfig;
use APP\plugins\generic\pkpTurnstile\classes\TurnstileKeyCheck;
use APP\plugins\generic\pkpTurnstile\PkpTurnstilePlugin;
use APP\plugins\generic\pkpTurnstile\TurnstileSettingsForm;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\MockObject;
use PKP\core\PKPComponentRouter;
use PKP\core\PKPRequest;
use PKP\facades\Locale;
use PKP\tests\PKPTestCase;

/**
 * @covers \APP\plugins\generic\pkpTurnstile\TurnstileSettingsForm
 */
#[CoversClass(TurnstileSettingsForm::class)]
class TurnstileSettingsFormTest extends PKPTestCase
{
    use ConfigFixture;

    /** @var array setting name => stored value */
    private array $stored = [];

    /** @var array[] recorded updateSetting calls: [name, value, type] */
    private array $updates = [];

    /** @var PkpTurnstilePlugin&MockObject */
    private $plugin;

    private $request;

    /** @var TurnstileKeyCheck&MockObject */
    private $keyCheck;

    /** @var array[] recorded key checks: [siteKey, secretKey, token, clientError] */
    private array $keyChecks = [];

    /** Locale key the key check returns, or null when the keys work. */
    private ?string $keyCheckProblem = null;

    protected function getMockedDAOs(): array
    {
        return [...parent::getMockedDAOs(), 'PluginSettingsDAO'];
    }

    protected function setUp(): void
    {
        parent::setUp();
        $this->mockRecaptchaV3Plugin(false);
        $this->stored = [];
        $this->updates = [];
        $this->request = $this->mockSettingsRequest();
        $this->plugin = $this->createMock(PkpTurnstilePlugin::class);
        $this->plugin->method('getSettingsContextId')->willReturn(null);
        $this->plugin->method('getName')->willReturn('pkpturnstileplugin');
        $this->plugin->method('getSetting')->willReturnCallback(fn ($contextId, $name) => $this->stored[$name] ?? null);
        $this->plugin->method('updateSetting')->willReturnCallback(function ($contextId, $name, $value, $type = null) {
            $this->assertNull($contextId);
            $this->stored[$name] = $value;
            $this->updates[] = [$name, $value, $type];
        });
        // The plugin's own messages, as when the plugin is registered.
        Locale::registerPath(dirname(__DIR__) . '/locale');
        $this->keyChecks = [];
        $this->keyCheckProblem = null;
        $this->keyCheck = $this->createMock(TurnstileKeyCheck::class);
        $this->keyCheck->method('check')->willReturnCallback(function ($siteKey, $secretKey, $token, $clientError) {
            $this->keyChecks[] = [$siteKey, $secretKey, $token, $clientError];
            return $this->keyCheckProblem;
        });
        $this->plugin->method('getKeyCheck')->willReturn($this->keyCheck);
        // The real template file, so fetch() renders what admins see.
        $this->plugin->method('getTemplateResource')->willReturn('file:' . dirname(__DIR__) . '/templates/settingsForm.tpl');
    }

    protected function tearDown(): void
    {
        unset($_POST['csrfToken']);
        $_POST = [];
        parent::tearDown();
    }

    public function testInitDataDefaultsOnFirstOpen(): void
    {
        $form = $this->makeForm();
        $form->initData();
        $this->assertSame('', $form->getData('siteKey'));
        $this->assertSame('', $form->getData('secretKey'));
        $this->assertTrue($form->getData('captchaOnLogin'));
        $this->assertTrue($form->getData('captchaOnRegister'));
        $this->assertTrue($form->getData('captchaOnLostPassword'));
        $this->assertFalse($form->getData('enforceHostname'));
    }

    public function testInitDataLoadsStoredValues(): void
    {
        $this->stored = ['siteKey' => 'k', 'captchaOnLogin' => false, 'enforceHostname' => true];
        $form = $this->makeForm();
        $form->initData();
        $this->assertSame('k', $form->getData('siteKey'));
        $this->assertFalse($form->getData('captchaOnLogin'));
        $this->assertTrue($form->getData('captchaOnRegister'));
        $this->assertTrue($form->getData('enforceHostname'));
    }

    public function testInitDataNeverExposesSecret(): void
    {
        $this->stored = ['secretKey' => 's3cret'];
        $form = $this->makeForm();
        $form->initData();
        $this->assertSame('', $form->getData('secretKey'));
    }

    public function testValidWithAllFields(): void
    {
        $form = $this->postedForm($this->validPostData());
        $this->assertTrue($form->validate(false), print_r($form->getErrorsArray(), true));
    }

    public static function blankProvider(): array
    {
        return ['empty' => [''], 'whitespace' => ['   ']];
    }

    /**
     * @dataProvider blankProvider
     */
    #[DataProvider('blankProvider')]
    public function testSiteKeyRequired(string $siteKey): void
    {
        $form = $this->postedForm($this->validPostData(['siteKey' => $siteKey]));
        $this->assertFalse($form->validate(false));
        $this->assertSame(['siteKey'], array_keys($form->getErrorsArray()));
    }

    public function testSecretRequiredWhenNoneStored(): void
    {
        $form = $this->postedForm($this->validPostData(['secretKey' => '']));
        $this->assertFalse($form->validate(false));
        $this->assertSame(['secretKey'], array_keys($form->getErrorsArray()));
    }

    public function testSecretOptionalWhenAlreadyStored(): void
    {
        $this->stored = ['secretKey' => 's3cret'];
        $form = $this->postedForm($this->validPostData(['secretKey' => '']));
        $this->assertTrue($form->validate(false), print_r($form->getErrorsArray(), true));
    }

    public function testValidateChecksTheTypedKeys(): void
    {
        $form = $this->postedForm($this->validPostData(['siteKey' => ' k ', 'secretKey' => ' s ', 'keyCheckToken' => 'tok', 'keyCheckError' => '']));
        $this->assertTrue($form->validate(false));
        $this->assertSame([['k', 's', 'tok', '']], $this->keyChecks);
    }

    public function testValidateChecksWithTheSavedSecretWhenFieldEmpty(): void
    {
        $this->stored = ['secretKey' => 'saved'];
        $form = $this->postedForm($this->validPostData(['secretKey' => '', 'keyCheckError' => 'invalid-site-key']));
        $form->validate(false);
        $this->assertSame([['site-key', 'saved', null, 'invalid-site-key']], $this->keyChecks);
    }

    public function testKeyCheckSkippedWhenOtherChecksFail(): void
    {
        $form = $this->postedForm($this->validPostData(['siteKey' => '']));
        $this->assertFalse($form->validate(false));
        $this->assertSame([], $this->keyChecks);
    }

    public static function keyCheckProblemProvider(): array
    {
        return [
            'site key refused' => ['siteKeyRefused', 'siteKey'],
            'domain missing' => ['domain', 'siteKey'],
            'secret rejected' => ['secretRejected', 'secretKey'],
            'browser could not reach Cloudflare' => ['browserUnreachable', 'keyCheck'],
            'server could not reach Cloudflare' => ['serverUnreachable', 'keyCheck'],
            'expired' => ['expired', 'keyCheck'],
        ];
    }

    /**
     * @dataProvider keyCheckProblemProvider
     */
    #[DataProvider('keyCheckProblemProvider')]
    public function testKeyCheckProblemRefusesTheSave(string $problem, string $field): void
    {
        $this->keyCheckProblem = $problem;
        $form = $this->postedForm($this->validPostData());
        $this->assertFalse($form->validate(false));
        $errors = $form->getErrorsArray();
        $this->assertSame([$field], array_keys($errors));
        $this->assertStringNotContainsString('##', $errors[$field], 'message is translated');
    }

    public function testDomainProblemNamesTheHostname(): void
    {
        $this->keyCheckProblem = 'domain';
        $form = $this->postedForm($this->validPostData());
        $form->validate(false);
        $host = $this->request->getServerHost(null, false);
        $this->assertStringContainsString($host, $form->getErrorsArray()['siteKey']);
    }

    public function testFetchAddsTheKeyCheckFieldsScriptAndWidgetContainer(): void
    {
        $html = $this->withCoreCaptchas([], fn () => $this->fetchForm());
        $this->assertMatchesRegularExpression('/<input[^>]*type="hidden"[^>]*name="keyCheckToken"|<input[^>]*name="keyCheckToken"[^>]*type="hidden"/', $html);
        $this->assertMatchesRegularExpression('/<input[^>]*type="hidden"[^>]*name="keyCheckError"|<input[^>]*name="keyCheckError"[^>]*type="hidden"/', $html);
        $this->assertStringContainsString('js/turnstileKeyCheck.js', $html);
        $this->assertStringNotContainsString('keyCheckFrame', $html);
        $this->assertStringNotContainsString('frameUrl', $html);
        $this->assertStringContainsString('"action":"admin_settings"', $html);
        $this->assertStringContainsString('"apiUrl":"https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"', $html);
        // The widget goes above the buttons.
        $this->assertMatchesRegularExpression('/<div class="pkp_turnstile_keyCheck"><\/div>/', $html);
        $this->assertLessThan(strpos($html, 'type="submit"'), strpos($html, 'pkp_turnstile_keyCheck'));
    }

    public function testRejectsGetRequest(): void
    {
        $form = $this->postedForm($this->validPostData());
        $_SERVER['REQUEST_METHOD'] = 'GET';
        $this->assertFalse($form->validate(false));
    }

    public function testRejectsMissingCsrf(): void
    {
        $form = $this->postedForm($this->validPostData(), false);
        $this->assertFalse($form->validate(false));
    }

    public function testExecuteSavesAllSettingsWithTypes(): void
    {
        $data = $this->validPostData(['siteKey' => 'k', 'secretKey' => 's', 'enforceHostname' => null]);
        unset($data['captchaOnRegister'], $data['enforceHostname']);
        $form = $this->postedForm($data);
        $this->assertTrue($form->validate(false));
        $form->execute();
        $this->assertSame([
            ['siteKey', 'k', 'string'],
            ['secretKey', 's', 'string'],
            ['captchaOnLogin', true, 'bool'],
            ['captchaOnRegister', false, 'bool'],
            ['captchaOnLostPassword', true, 'bool'],
            ['enforceHostname', false, 'bool'],
        ], $this->updates);
    }

    public function testExecuteTrimsKeys(): void
    {
        $form = $this->makeForm();
        $form->setData('siteKey', '  k  ');
        $form->setData('secretKey', '  s  ');
        $form->execute();
        $this->assertSame('k', $this->stored['siteKey']);
        $this->assertSame('s', $this->stored['secretKey']);
    }

    public function testExecuteKeepsSecretWhenFieldEmpty(): void
    {
        $this->stored = ['secretKey' => 'old'];
        $form = $this->postedForm($this->validPostData(['secretKey' => '']));
        $this->assertTrue($form->validate(false));
        $form->execute();
        $this->assertNotContains('secretKey', array_column($this->updates, 0));
        $this->assertSame('old', $this->stored['secretKey']);
    }

    public function testExecuteReplacesSecretWhenProvided(): void
    {
        $this->stored = ['secretKey' => 'old'];
        $form = $this->postedForm($this->validPostData(['secretKey' => 'new']));
        $this->assertTrue($form->validate(false));
        $form->execute();
        $this->assertSame('new', $this->stored['secretKey']);
    }

    public function testExecuteResetsPluginConfigCache(): void
    {
        $this->plugin->expects($this->once())->method('setConfig')->with(null);
        $form = $this->postedForm($this->validPostData());
        $form->execute();
    }

    /**
     * One warning for each core captcha that is on, and none for the others.
     *
     * @dataProvider coreCaptchaProvider
     */
    #[DataProvider('coreCaptchaProvider')]
    public function testFetchShowsAWarningForEachCoreCaptchaOn(array $coreCaptchas): void
    {
        $html = $this->withCoreCaptchas($coreCaptchas, fn () => $this->fetchForm());
        foreach (TurnstileConfig::CORE_CAPTCHAS as $name) {
            $warning = $this->coreCaptchaWarning($name);
            in_array($name, $coreCaptchas, true)
                ? $this->assertStringContainsString($warning, $html, $name)
                : $this->assertStringNotContainsString($warning, $html, $name);
        }
    }

    public function testFetchHidesCoreCaptchaWarningsWhenOff(): void
    {
        $html = $this->withCoreCaptchas([], fn () => $this->fetchForm());
        foreach (TurnstileConfig::CORE_CAPTCHAS as $name) {
            $this->assertStringNotContainsString($this->coreCaptchaWarning($name), $html, $name);
        }
    }

    public function testFetchAlwaysExplainsTheConfigRequirement(): void
    {
        $requirement = htmlspecialchars(__('plugins.generic.turnstile.settings.conflictRequirement'), ENT_QUOTES);
        $this->assertStringNotContainsString('##', $requirement);
        foreach ([[], ['recaptcha'], ['altcha']] as $coreCaptchas) {
            $html = $this->withCoreCaptchas($coreCaptchas, fn () => $this->fetchForm());
            $this->assertStringContainsString($requirement, $html);
            // At the top, before the fields.
            $this->assertLessThan(strpos($html, 'name="siteKey"'), strpos($html, $requirement));
        }
    }

    /**
     * @dataProvider coreCaptchaProvider
     */
    #[DataProvider('coreCaptchaProvider')]
    public function testFetchDisablesSaveWhileACoreCaptchaIsOn(array $coreCaptchas): void
    {
        $html = $this->withCoreCaptchas($coreCaptchas, fn () => $this->fetchForm());
        $this->assertMatchesRegularExpression('/<button[^>]*type="submit"[^>]*disabled="disabled"/', $html);
    }

    public function testFetchEnablesSaveWhileCoreCaptchasOff(): void
    {
        $html = $this->withCoreCaptchas([], fn () => $this->fetchForm());
        $this->assertMatchesRegularExpression('/<button[^>]*type="submit"/', $html);
        $this->assertDoesNotMatchRegularExpression('/<button[^>]*type="submit"[^>]*disabled/', $html);
    }

    /**
     * A save sent anyway (the button is disabled) is refused before the key check.
     *
     * @dataProvider coreCaptchaProvider
     */
    #[DataProvider('coreCaptchaProvider')]
    public function testSaveRefusedWhileACoreCaptchaIsOn(array $coreCaptchas): void
    {
        $form = $this->postedForm($this->validPostData());
        $valid = $this->withCoreCaptchas($coreCaptchas, fn () => $form->validate(false));
        $this->assertFalse($valid);
        $this->assertSame(['conflict'], array_keys($form->getErrorsArray()));
        $this->assertSame(
            __('plugins.generic.turnstile.settings.conflictSaveBlocked', ['settings' => implode(', ', $coreCaptchas)]),
            $form->getErrorsArray()['conflict']
        );
        $this->assertSame([], $this->keyChecks, 'keys are not checked');
    }

    public function testFetchSecretFieldIsPasswordAndEmpty(): void
    {
        $this->stored = ['siteKey' => 'k', 'secretKey' => 's3cret-value'];
        $html = $this->withCoreCaptchas([], fn () => $this->fetchForm());
        $this->assertMatchesRegularExpression('/<input[^>]*type="password"[^>]*name="secretKey"|<input[^>]*name="secretKey"[^>]*type="password"/', $html);
        $this->assertStringNotContainsString('s3cret-value', $html);
        $this->assertStringContainsString(__('plugins.generic.turnstile.settings.secretKey.saved'), $html);
    }

    public function testFetchAfterFailedSaveShowsErrors(): void
    {
        $form = $this->postedForm($this->validPostData(['siteKey' => '']));
        $this->assertFalse($form->validate(false));
        $html = $this->withCoreCaptchas([], fn () => $form->fetch($this->request));
        $this->assertStringContainsString(__('plugins.generic.turnstile.settings.siteKeyRequired'), $html);
    }

    public function testValidateRefusesSaveWhileRecaptchaV3Enabled(): void
    {
        $this->mockRecaptchaV3Plugin(true);
        $form = $this->postedForm($this->validPostData());
        $valid = $this->withCoreCaptchas([], fn () => $form->validate(false));
        $this->assertFalse($valid);
        $this->assertSame(
            __('plugins.generic.turnstile.settings.conflictSaveBlocked', ['settings' => 'recaptchaV3']),
            $form->getErrorsArray()['conflict']
        );
        $this->assertSame([], $this->keyChecks, 'keys are not checked');
    }

    public function testFetchShowsRecaptchaV3ConflictWarning(): void
    {
        $this->mockRecaptchaV3Plugin(true);
        $html = $this->withCoreCaptchas([], fn () => $this->fetchForm());
        $this->assertStringContainsString($this->coreCaptchaWarning('recaptchaV3'), $html);
        $this->assertMatchesRegularExpression('/<button[^>]*type="submit"[^>]*disabled="disabled"/', $html);
    }

    public function testFetchShowsTestKeysWarning(): void
    {
        $warning = htmlspecialchars(__('plugins.generic.turnstile.settings.testKeys'), ENT_QUOTES);
        $this->assertStringNotContainsString('##', $warning);
        $this->stored = ['siteKey' => 'k', 'secretKey' => '1x0000000000000000000000000000000AA'];
        $this->assertStringContainsString($warning, $this->withCoreCaptchas([], fn () => $this->fetchForm()));
        $this->stored = ['siteKey' => 'k', 'secretKey' => 'secret-key'];
        $this->assertStringNotContainsString($warning, $this->withCoreCaptchas([], fn () => $this->fetchForm()));
    }

    public function testFetchHasNoScoreField(): void
    {
        $html = $this->withCoreCaptchas([], fn () => $this->fetchForm());
        $this->assertStringNotContainsString('scoreThreshold', $html);
    }

    private function coreCaptchaWarning(string $name): string
    {
        return htmlspecialchars(__('plugins.generic.turnstile.settings.conflict.' . $name), ENT_QUOTES);
    }

    private function makeForm(): TurnstileSettingsForm
    {
        return new TurnstileSettingsForm($this->plugin);
    }

    private function validPostData(array $overrides = []): array
    {
        return array_merge([
            'siteKey' => 'site-key',
            'secretKey' => 'secret-key',
            'captchaOnLogin' => '1',
            'captchaOnRegister' => '1',
            'captchaOnLostPassword' => '1',
            'enforceHostname' => '',
        ], $overrides);
    }

    /**
     * Simulate a POST of $data (with a valid CSRF token) and read it into a new form.
     */
    private function postedForm(array $data, bool $withCsrf = true): TurnstileSettingsForm
    {
        $this->request = $this->mockSettingsRequest();
        $_SERVER['REQUEST_METHOD'] = 'POST';
        $_POST = $data;
        // A CLI session has no token until one is made; core makes it on the first page view.
        $this->request->getSession()->regenerateToken();
        if ($withCsrf) {
            $_POST['csrfToken'] = $this->request->getSession()->token();
        }
        $form = $this->makeForm();
        $form->readInputData();
        return $form;
    }

    /**
     * Core opens the settings form through the plugin grid, a component
     * request; the form's own URL is built from it.
     */
    private function mockSettingsRequest(): PKPRequest
    {
        $request = $this->mockRequest('index/$$$call$$$/grid/settings/plugins/settings-plugin-grid/manage');
        $dispatcher = $request->getRouter()->getDispatcher();
        $dispatcher->addRouterName('\\PKP\\core\\PKPComponentRouter', Application::ROUTE_COMPONENT);
        $router = new PKPComponentRouter();
        $router->setApplication(Application::get());
        $router->setDispatcher($dispatcher);
        $request->setRouter($router);
        return $request;
    }

    private function fetchForm(): string
    {
        $form = $this->makeForm();
        $form->initData();
        return $form->fetch($this->request);
    }
}
