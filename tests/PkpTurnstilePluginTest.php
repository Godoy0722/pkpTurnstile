<?php

/**
 * @file plugins/generic/pkpTurnstile/tests/PkpTurnstilePluginTest.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class PkpTurnstilePluginTest
 *
 * @brief Tests for the plugin's hooks into OJS/OMP/OPS.
 */

import('lib.pkp.classes.site.VersionCheck');
import('lib.pkp.pages.login.LoginHandler');
import('lib.pkp.pages.user.RegistrationHandler');
import('lib.pkp.tests.PKPTestCase');
require_once(__DIR__ . '/ConfigFixture.php');
require_once(__DIR__ . '/CloudflareResponseFixture.php');
import('plugins.generic.pkpTurnstile.PkpTurnstilePlugin');
import('plugins.generic.pkpTurnstile.classes.TurnstileResult');
import('plugins.generic.pkpTurnstile.classes.TurnstileVerifier');
import('plugins.generic.pkpTurnstile.pages.TurnstileLoginHandler');
import('plugins.generic.pkpTurnstile.pages.TurnstileRegistrationHandler');

/**
 * @covers PkpTurnstilePlugin
 */
class PkpTurnstilePluginTest extends PKPTestCase {
	use ConfigFixture;
	use CloudflareResponseFixture;

	private $plugin;

	private $request;

	protected function setUp(): void {
		parent::setUp();
		// The plugin's messages, such as the error log lines.
		self::loadPluginTranslations();
		$this->history = [];
		$this->request = $this->mockRequest('index/login/index');
		$this->plugin = $this->makePlugin();
	}

	protected function tearDown(): void {
		AppLocale::setTranslations([]);
		parent::tearDown();
	}

	//
	// Scripts on the public pages
	//
	public function testTemplateDisplayAddsConfigAndFormScript(): void {
		$calls = $this->captureScripts();
		$this->assertSame(['turnstileConfig', 'turnstileForm'], array_column($calls, 0));
		$this->assertTrue($calls[0][2]['inline']);
		$this->assertStringEndsWith('/js/turnstile.js', $calls[1][1]);
	}

	public function testScriptsLoadOnEveryFrontendPage(): void {
		// Theme headers, footers and modals can hold a login form on any page.
		foreach ($this->captureScripts() as [$name, $script, $args]) {
			$this->assertSame(['frontend'], $args['contexts'], $name);
		}
	}

	public function testCloudflareApiIsNotLoadedEagerly(): void {
		foreach ($this->captureScripts() as [$name, $script, $args]) {
			$this->assertStringNotContainsString('challenges.cloudflare.com', $args['inline'] ?? false ? '' : $script, $name);
		}
	}

	public function testApiUrlRendersExplicitly(): void {
		$config = $this->decodeInlineConfig($this->captureScripts()[0][1]);
		$this->assertSame('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', $config['apiUrl']);
	}

	public function testInlineConfigListsOnlyProtectedForms(): void {
		$this->plugin->setConfig(self::makeConfig(['captchaOnLogin' => false]));
		$config = $this->decodeInlineConfig($this->captureScripts()[0][1]);
		$this->assertSame('site-key', $config['siteKey']);
		$this->assertSame([
			['action' => 'register', 'url' => $this->request->url(null, 'user', 'register')],
			['action' => 'lost_password', 'url' => $this->request->url(null, 'login', 'requestResetPassword')],
		], $config['forms']);
	}

	public static function pageActionProvider(): array {
		return [
			'login page' => ['index/login/index', 'login'],
			'failed login' => ['index/login/signIn', 'login'],
			'registration page' => ['index/user/register', 'register'],
			'lost password page' => ['index/login/lostPassword', 'lost_password'],
			'failed lost password' => ['index/login/requestResetPassword', 'lost_password'],
			'home page' => ['index/index/index', null],
			'other login op' => ['index/login/signOut', null],
			'other user op' => ['index/user/profile', null],
		];
	}

	/**
	 * @dataProvider pageActionProvider
	 */
	public function testInlineConfigNamesTheFormOfThePage(string $path, ?string $pageAction): void {
		$this->request = $this->mockRequest($path);
		$config = $this->decodeInlineConfig($this->captureScripts()[0][1]);
		$this->assertSame($pageAction, $config['pageAction']);
	}

	public function testInlineConfigNamesNoFormWhenThePageFormIsNotProtected(): void {
		$this->plugin->setConfig(self::makeConfig(['captchaOnLogin' => false]));
		$config = $this->decodeInlineConfig($this->captureScripts()[0][1]);
		$this->assertNull($config['pageAction']);
	}

	public function testInlineConfigNeverContainsSecret(): void {
		$this->assertStringNotContainsString('secret-key', $this->captureScripts()[0][1]);
	}

	public function testInlineConfigEscapesHostileSiteKey(): void {
		$hostile = '</script><script>alert(1)</script>';
		$this->plugin->setConfig(self::makeConfig(['siteKey' => $hostile]));
		$inline = $this->captureScripts()[0][1];
		$this->assertStringNotContainsString('</script>', $inline);
		$this->assertStringNotContainsString('<', $inline);
		$this->assertSame($hostile, $this->decodeInlineConfig($inline)['siteKey']);
	}

	public function testInlineConfigHasNoTokenField(): void {
		// The widget names its own hidden field.
		$this->assertArrayNotHasKey('tokenField', $this->decodeInlineConfig($this->captureScripts()[0][1]));
	}

	public function testTemplateDisplayNoopWhenNothingProtected(): void {
		$this->plugin->setConfig(self::makeConfig(['captchaOnLogin' => false, 'captchaOnRegister' => false, 'captchaOnLostPassword' => false]));
		$this->assertSame([], $this->captureScripts());
	}

	/**
	 * @dataProvider coreCaptchaProvider
	 */
	public function testTemplateDisplayNoopWhenACoreCaptchaIsOn(array $coreCaptchas): void {
		$this->plugin->setConfig(self::makeConfig([], $coreCaptchas));
		$this->assertSame([], $this->captureScripts());
	}

	//
	// Token verification
	//
	public function testVerifyRequestReadsTokenFieldAndIp(): void {
		$this->post(['cf-turnstile-response' => 'tok'], ['REMOTE_ADDR' => '203.0.113.7']);
		$this->useCloudflare([self::cloudflareResponse(self::goodBody())]);
		$this->assertTrue($this->plugin->verifyRequest($this->request, 'login')->passed());
		$params = $this->sentParams();
		$this->assertSame('tok', $params['response']);
		$this->assertSame('203.0.113.7', $params['remoteip']);
	}

	public function testVerifyRequestSendsHostWithoutPort(): void {
		$this->post(['cf-turnstile-response' => 'tok'], ['HTTP_HOST' => 'site.test:8000']);
		$this->plugin->setConfig(self::makeConfig(['enforceHostname' => true]));
		$this->useCloudflare([self::cloudflareResponse(self::goodBody(['hostname' => 'site.test']))]);
		$result = $this->plugin->verifyRequest($this->request, 'login');
		$this->assertTrue($result->passed(), $result->getReason());
	}

	public function testVerifyRequestIsMemoizedPerAction(): void {
		$this->post(['cf-turnstile-response' => 'tok']);
		$this->useCloudflare([self::cloudflareResponse(self::goodBody(['action' => 'register']))]);
		$first = $this->plugin->verifyRequest($this->request, 'register');
		$second = $this->plugin->verifyRequest($this->request, 'register');
		$this->assertCount(1, $this->history);
		$this->assertSame($first, $second);
	}

	public function testVerifyRequestDifferentActionsNotShared(): void {
		$this->post(['cf-turnstile-response' => 'tok']);
		$this->useCloudflare([
			self::cloudflareResponse(self::goodBody(['action' => 'login'])),
			self::cloudflareResponse(self::goodBody(['action' => 'register'])),
		]);
		$this->assertTrue($this->plugin->verifyRequest($this->request, 'login')->passed());
		$this->assertTrue($this->plugin->verifyRequest($this->request, 'register')->passed());
		$this->assertCount(2, $this->history);
	}

	public function testVerifyRequestArrayTokenIsMissing(): void {
		$this->post(['cf-turnstile-response' => ['a']]);
		$this->useCloudflare([]);
		$this->assertSame(TurnstileResult::REASON_MISSING_TOKEN, $this->plugin->verifyRequest($this->request, 'login')->getReason());
		$this->assertCount(0, $this->history);
	}

	public function testVerifyRequestLogsServerSideProblems(): void {
		$this->post(['cf-turnstile-response' => 'tok']);
		$this->useCloudflare([self::cloudflareResponse(['success' => false, 'error-codes' => ['invalid-input-secret']])]);
		$log = $this->captureErrorLog(function () { return $this->plugin->verifyRequest($this->request, 'login'); });
		// PKP 3.3's test locale does not fill in {$reason} and {$errorCodes}.
		$this->assertStringContainsString('Turnstile: {$reason} [{$errorCodes}]', $log);
	}

	public function testPassedResultIsNotLogged(): void {
		$this->post(['cf-turnstile-response' => 'tok']);
		$this->useCloudflare([self::cloudflareResponse(self::goodBody(['error-codes' => ['x']]))]);
		$log = $this->captureErrorLog(function () { return $this->plugin->verifyRequest($this->request, 'login'); });
		$this->assertSame('', $log);
	}

	public function testVerifyRequestDoesNotLogVisitorFailures(): void {
		$this->post(['cf-turnstile-response' => 'tok']);
		$this->useCloudflare([self::cloudflareResponse(['success' => false, 'error-codes' => ['invalid-input-response']])]);
		$log = $this->captureErrorLog(function () { return $this->plugin->verifyRequest($this->request, 'login'); });
		$this->assertSame('', $log);
	}

	//
	// Login and lost password
	//
	public static function replacedOpProvider(): array {
		return ['sign in' => ['signIn'], 'lost password' => ['requestResetPassword']];
	}

	/**
	 * @dataProvider replacedOpProvider
	 */
	public function testLoadHandlerReplacesProtectedOps(string $op): void {
		$this->assertSame('TurnstileLoginHandler', $this->plugin->getHandlerClass('login', $op));
	}

	/**
	 * HANDLER_CLASS can be defined only once per process.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function testLoadHandlerDefinesHandlerClass(): void {
		$returned = $this->callLoadHandler('login', 'signIn');
		$this->assertTrue($returned);
		$this->assertSame('TurnstileLoginHandler', HANDLER_CLASS);
		$this->assertTrue(class_exists('TurnstileLoginHandler', false));
	}

	/**
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function testLoadHandlerLeavesOtherOpsToCore(): void {
		$returned = $this->callLoadHandler('login', 'index');
		$this->assertFalse($returned);
		$this->assertFalse(defined('HANDLER_CLASS'));
	}

	public static function otherLoginOpProvider(): array {
		return [['index'], ['lostPassword'], ['signOut'], ['resetPassword'], ['signInAsUser'], ['']];
	}

	/**
	 * @dataProvider otherLoginOpProvider
	 */
	public function testLoadHandlerIgnoresOtherLoginOps(string $op): void {
		$this->assertNull($this->plugin->getHandlerClass('login', $op));
	}

	public function testLoadHandlerIgnoresOtherPages(): void {
		$this->assertNull($this->plugin->getHandlerClass('user', 'signIn'));
	}

	public function testLoadHandlerRespectsLoginToggle(): void {
		$this->plugin->setConfig(self::makeConfig(['captchaOnLogin' => false]));
		$this->assertNull($this->plugin->getHandlerClass('login', 'signIn'));
		$this->assertSame('TurnstileLoginHandler', $this->plugin->getHandlerClass('login', 'requestResetPassword'));
	}

	public function testLoadHandlerRespectsLostPasswordToggle(): void {
		$this->plugin->setConfig(self::makeConfig(['captchaOnLostPassword' => false]));
		$this->assertNull($this->plugin->getHandlerClass('login', 'requestResetPassword'));
		$this->assertSame('TurnstileLoginHandler', $this->plugin->getHandlerClass('login', 'signIn'));
	}

	/**
	 * @dataProvider coreCaptchaProvider
	 */
	public function testLoadHandlerNoopWhenACoreCaptchaIsOn(array $coreCaptchas): void {
		$this->plugin->setConfig(self::makeConfig([], $coreCaptchas));
		foreach ([['login', 'signIn'], ['login', 'requestResetPassword'], ['user', 'register']] as [$page, $op]) {
			$this->assertNull($this->plugin->getHandlerClass($page, $op), "{$page}/{$op}");
		}
	}

	public function testHandlerKeepsAllCoreOps(): void {
		$missing = array_diff(get_class_methods(LoginHandler::class), get_class_methods(TurnstileLoginHandler::class));
		$this->assertSame([], array_values($missing));
	}

	public function testHandlerSignInSignatureCompatible(): void {
		$this->assertSame(2, (new ReflectionMethod(TurnstileLoginHandler::class, 'signIn'))->getNumberOfParameters());
		$this->assertSame(2, (new ReflectionMethod(TurnstileLoginHandler::class, 'requestResetPassword'))->getNumberOfParameters());
	}

	//
	// Registration handler
	//
	public static function registrationOpProvider(): array {
		return ['form page' => ['register'], 'legacy op' => ['registerUser']];
	}

	/**
	 * @dataProvider registrationOpProvider
	 */
	public function testLoadHandlerReplacesRegistrationOps(string $op): void {
		$this->assertSame('TurnstileRegistrationHandler', $this->plugin->getHandlerClass('user', $op));
	}

	public static function otherUserOpProvider(): array {
		return [['index'], ['profile'], ['activateUser'], ['signIn'], ['']];
	}

	/**
	 * @dataProvider otherUserOpProvider
	 */
	public function testLoadHandlerIgnoresOtherUserOps(string $op): void {
		$this->assertNull($this->plugin->getHandlerClass('user', $op));
	}

	public function testLoadHandlerRespectsRegisterToggle(): void {
		$this->plugin->setConfig(self::makeConfig(['captchaOnRegister' => false]));
		$this->assertNull($this->plugin->getHandlerClass('user', 'register'));
		$this->assertSame('TurnstileLoginHandler', $this->plugin->getHandlerClass('login', 'signIn'));
	}

	public function testRegistrationHandlerKeepsAllCoreOps(): void {
		$missing = array_diff(get_class_methods(RegistrationHandler::class), get_class_methods(TurnstileRegistrationHandler::class));
		$this->assertSame([], array_values($missing));
		$this->assertSame(2, (new ReflectionMethod(TurnstileRegistrationHandler::class, 'register'))->getNumberOfParameters());
	}

	//
	// Installation
	//
	public function testSettingsAreStoredUnderSiteContext(): void {
		$this->assertSame(CONTEXT_SITE, $this->plugin->getSettingsContextId());
	}

	//
	// Where the plugin is listed
	//
	public function testListedInAdministrationPluginList(): void {
		$this->assertNull($this->request->getContext());
		$this->assertFalse($this->plugin->getHideManagement());
	}

	public function testVersionFileDeclaresSitewideLazyLoadPlugin(): void {
		// Without sitewide, PKP never loads a site plugin inside a context.
		$info = VersionCheck::parseVersionXML(dirname(__DIR__) . '/version.xml');
		$this->assertSame(1, $info['sitewide']);
		$this->assertSame(1, (int) $info['lazy-load']);
		$this->assertSame('PkpTurnstilePlugin', $info['class']);
		$this->assertSame('plugins.generic', $info['type']);
	}

	//
	// Helpers
	//
	/**
	 * Call the LoadHandler hook the way PKPPageRouter does.
	 */
	private function callLoadHandler(string $page, string $op): bool {
		$sourceFile = "pages/{$page}/index.php";
		return $this->plugin->callbackLoadHandler('LoadHandler', [&$page, &$op, &$sourceFile]);
	}

	/**
	 * Start a fresh POST request with the given body and server vars.
	 */
	private function post(array $body, array $server = []): void {
		$this->request = $this->mockRequest('index/login/signIn');
		Registry::delete('remoteIpAddr');
		$_SERVER = array_merge($_SERVER, ['REQUEST_METHOD' => 'POST', 'REMOTE_ADDR' => '198.51.100.1', 'HTTP_HOST' => 'site.test'], $server);
		$_POST = $body;
		$_GET = [];
	}

	private function useCloudflare(array $queue): void {
		$this->plugin->setVerifier(new TurnstileVerifier($this->makeHttpClient($queue), $this->plugin->getConfig()));
	}

	private function captureErrorLog(callable $callback): string {
		$file = tempnam(sys_get_temp_dir(), 'turnstile');
		$old = ini_set('error_log', $file);
		try {
			$callback();
		} finally {
			ini_set('error_log', $old === false ? '' : $old);
		}
		$log = (string) file_get_contents($file);
		unlink($file);
		return $log;
	}

	private function makePlugin(): PkpTurnstilePlugin {
		$plugin = new PkpTurnstilePlugin();
		$plugin->setConfig(self::makeConfig());
		return $plugin;
	}

	/**
	 * Run the TemplateManager::display callback and return its addJavaScript calls.
	 *
	 * @return array[] [name, script, args]
	 */
	private function captureScripts(): array {
		$calls = [];
		$templateMgr = $this->createMock(TemplateManager::class);
		$templateMgr->method('addJavaScript')->willReturnCallback(function ($name, $script, $args = []) use (&$calls) {
			$calls[] = [$name, $script, $args];
		});
		$this->assertFalse($this->plugin->callbackTemplateDisplay('TemplateManager::display', [$templateMgr, 'frontend/pages/userLogin.tpl']));
		return $calls;
	}

	private function decodeInlineConfig(string $inline): array {
		$this->assertMatchesRegularExpression('/^window\.pkpTurnstile = (.*);$/s', $inline);
		preg_match('/^window\.pkpTurnstile = (.*);$/s', $inline, $match);
		return json_decode($match[1], true, 512, JSON_THROW_ON_ERROR);
	}
}
