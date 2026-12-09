<?php

/**
 * @file plugins/generic/pkpTurnstile/PkpTurnstilePlugin.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @class PkpTurnstilePlugin
 *
 * @ingroup plugins_generic_pkpTurnstile
 *
 * @brief Protects login, registration and lost password with Cloudflare Turnstile.
 */

namespace APP\plugins\generic\pkpTurnstile;

use APP\core\Application;
use APP\core\Services;
use APP\plugins\generic\pkpTurnstile\classes\TurnstileConfig;
use APP\plugins\generic\pkpTurnstile\classes\TurnstileKeyCheck;
use APP\plugins\generic\pkpTurnstile\classes\TurnstileResult;
use APP\plugins\generic\pkpTurnstile\classes\TurnstileVerifier;
use APP\plugins\generic\pkpTurnstile\pages\TurnstileLoginHandler;
use APP\plugins\generic\pkpTurnstile\pages\TurnstileRegistrationHandler;
use PKP\core\JSONMessage;
use PKP\core\PKPPageRouter;
use PKP\core\PKPRequest;
use PKP\linkAction\LinkAction;
use PKP\linkAction\request\AjaxModal;
use PKP\plugins\GenericPlugin;
use PKP\plugins\Hook;

class PkpTurnstilePlugin extends GenericPlugin
{
    public const TOKEN_FIELD = 'cf-turnstile-response';

    public const API_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

    /** Safe to print inside a <script> tag. */
    public const SCRIPT_JSON_FLAGS = JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES;

    /** The form each page is built around, as [page => [op => action]]. */
    private const PAGE_ACTIONS = [
        'login' => [
            'index' => TurnstileConfig::ACTION_LOGIN,
            'signIn' => TurnstileConfig::ACTION_LOGIN,
            'lostPassword' => TurnstileConfig::ACTION_LOST_PASSWORD,
            'requestResetPassword' => TurnstileConfig::ACTION_LOST_PASSWORD,
        ],
        'user' => [
            'register' => TurnstileConfig::ACTION_REGISTER,
            'registerUser' => TurnstileConfig::ACTION_REGISTER,
        ],
    ];

    private ?TurnstileConfig $config = null;

    private ?TurnstileVerifier $verifier = null;

    /** @var TurnstileResult[] keyed by action */
    private array $resultsByAction = [];

    /**
     * @copydoc Plugin::register()
     */
    public function register($category, $path, $mainContextId = null)
    {
        $success = parent::register($category, $path, $mainContextId);
        if (!$success || Application::isUnderMaintenance() || !$this->getEnabled()) {
            return $success;
        }

        $config = $this->getConfig();
        if ($config->isActive()) {
            Hook::add('TemplateManager::display', [$this, 'callbackTemplateDisplay']);
            Hook::add('LoadHandler', [$this, 'callbackLoadHandler']);
        } elseif ($config->getConflictingCaptchas()) {
            error_log(__('plugins.generic.turnstile.log.inactiveWhileConflict', [
                'settings' => implode(', ', $config->getConflictingCaptchas()),
            ]));
        }

        return $success;
    }

    /**
     * @copydoc Plugin::getDisplayName()
     */
    public function getDisplayName()
    {
        return __('plugins.generic.turnstile.displayName');
    }

    /**
     * @copydoc Plugin::getDescription()
     */
    public function getDescription()
    {
        return __('plugins.generic.turnstile.description');
    }

    /**
     * @copydoc Plugin::isSitePlugin()
     */
    public function isSitePlugin()
    {
        return true;
    }

    /**
     * Show the plugin only in the plugin list a site admin can open: Administration
     * on a site with several contexts, the context's list on a site with one.
     */
    public function getHideManagement()
    {
        if (Application::get()->getRequest()->getContext() === null) {
            return false;
        }
        return Services::get('context')->getCount() !== 1;
    }

    /**
     * @copydoc Plugin::getSettingsContextId()
     */
    public function getSettingsContextId()
    {
        return Application::CONTEXT_SITE;
    }

    /**
     * @copydoc Plugin::getActions()
     */
    public function getActions($request, $actionArgs)
    {
        $router = $request->getRouter();
        return array_merge(
            $this->getEnabled() ? [
                new LinkAction(
                    'settings',
                    new AjaxModal(
                        $router->url($request, null, null, 'manage', null, ['verb' => 'settings', 'plugin' => $this->getName(), 'category' => 'generic']),
                        $this->getDisplayName()
                    ),
                    __('manager.plugins.settings'),
                    null
                ),
            ] : [],
            parent::getActions($request, $actionArgs)
        );
    }

    /**
     * @copydoc Plugin::manage()
     */
    public function manage($args, $request)
    {
        if ($request->getUserVar('verb') !== 'settings') {
            return parent::manage($args, $request);
        }

        $form = new TurnstileSettingsForm($this);
        if ($request->getUserVar('save')) {
            $form->readInputData();
            if ($form->validate()) {
                $form->execute();
                return new JSONMessage(true);
            }
        } else {
            $form->initData();
        }

        return new JSONMessage(true, $form->fetch($request));
    }

    /**
     * @return array[] the protected forms as [['action' => string, 'url' => string], ...]
     */
    public function getProtectedFormUrls(PKPRequest $request): array
    {
        $urls = [
            ['action' => TurnstileConfig::ACTION_LOGIN, 'url' => $request->url(null, 'login', 'signIn')],
            ['action' => TurnstileConfig::ACTION_REGISTER, 'url' => $request->url(null, 'user', 'register')],
            ['action' => TurnstileConfig::ACTION_LOST_PASSWORD, 'url' => $request->url(null, 'login', 'requestResetPassword')],
        ];

        return array_values(array_filter($urls, fn ($form) => $this->getConfig()->isProtected($form['action'])));
    }

    /**
     * Add the form script to every frontend page, as themes can show a login
     * form anywhere (header, footer, modal). Cloudflare's script loads at once
     * only on the login, registration and lost password pages.
     *
     * @param array $params [TemplateManager, template]
     */
    public function callbackTemplateDisplay(string $hookName, array $params): bool
    {
        $templateMgr = $params[0];
        $request = Application::get()->getRequest();
        if (!($request->getRouter() instanceof PKPPageRouter)) {
            return false;
        }
        $protectedForms = $this->getProtectedFormUrls($request);
        if (!$protectedForms) {
            return false;
        }

        $pageAction = self::PAGE_ACTIONS[$request->getRequestedPage()][$request->getRequestedOp()] ?? null;
        $browserConfig = json_encode([
            'siteKey' => $this->getConfig()->getSiteKey(),
            'apiUrl' => self::API_URL,
            'forms' => $protectedForms,
            // Its widget is shown at once; the others wait until their form is used.
            'pageAction' => in_array($pageAction, array_column($protectedForms, 'action'), true) ? $pageAction : null,
        ], self::SCRIPT_JSON_FLAGS);

        $templateMgr->addJavaScript('turnstileConfig', 'window.pkpTurnstile = ' . $browserConfig . ';', [
            'inline' => true,
            'contexts' => ['frontend'],
        ]);

        $templateMgr->addJavaScript('turnstileForm', $request->getBaseUrl() . '/' . $this->getPluginPath() . '/js/turnstile.js', [
            'contexts' => ['frontend'],
        ]);

        return false;
    }

    /**
     * The result is kept because Cloudflare accepts each token only once.
     */
    public function verifyRequest(PKPRequest $request, string $action): TurnstileResult
    {
        if (isset($this->resultsByAction[$action])) {
            return $this->resultsByAction[$action];
        }

        $result = $this->getVerifier()->verify(
            $request->getUserVar(self::TOKEN_FIELD),
            $action,
            $request->getRemoteAddr(),
            $request->getServerHost(null, false)
        );

        // Failed visitors are not logged, only problems an admin can fix.
        if ($result->isServerSideProblem()) {
            error_log(__('plugins.generic.turnstile.log.verificationProblem', [
                'reason' => $result->getReason(),
                'errorCodes' => implode(',', $result->getErrorCodes()),
            ]));
        }

        return $this->resultsByAction[$action] = $result;
    }

    /**
     * Send the protected operations to handlers that check the token first.
     *
     * @param array $params [&$page, &$op, &$sourceFile, &$handler]
     */
    public function callbackLoadHandler(string $hookName, array $params): bool
    {
        [$page, $op] = $params;
        $config = $this->getConfig();

        if ($page === 'login') {
            $isProtected = ($op === 'signIn' && $config->isProtected(TurnstileConfig::ACTION_LOGIN))
                || ($op === 'requestResetPassword' && $config->isProtected(TurnstileConfig::ACTION_LOST_PASSWORD));

            if ($isProtected) {
                $params[3] = new TurnstileLoginHandler($this);
                return true;
            }
        } elseif ($page === 'user' && in_array($op, ['register', 'registerUser'], true) && $config->isProtected(TurnstileConfig::ACTION_REGISTER)) {
            $params[3] = new TurnstileRegistrationHandler($this);
            return true;
        }

        return false;
    }

    public function getVerifier(): TurnstileVerifier
    {
        return $this->verifier ??= new TurnstileVerifier(Application::get()->getHttpClient(), $this->getConfig());
    }

    public function getKeyCheck(): TurnstileKeyCheck
    {
        return new TurnstileKeyCheck(Application::get()->getHttpClient());
    }

    public function getConfig(): TurnstileConfig
    {
        return $this->config ??= TurnstileConfig::fromPlugin($this);
    }

    /**
     * Replace the configuration, or forget it (null) so it is read again.
     */
    public function setConfig(?TurnstileConfig $config): void
    {
        $this->config = $config;
        $this->verifier = null;
        $this->resultsByAction = [];
    }
}
