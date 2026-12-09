<?php

/**
 * @defgroup plugins_generic_pkpTurnstile Turnstile Plugin
 */

/**
 * @file plugins/generic/pkpTurnstile/index.php
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * @ingroup plugins_generic_pkpTurnstile
 *
 * @brief Wrapper for the Turnstile plugin.
 */

require_once('PkpTurnstilePlugin.inc.php');

return new PkpTurnstilePlugin();
