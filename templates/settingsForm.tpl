{**
 * plugins/generic/pkpTurnstile/templates/settingsForm.tpl
 *
 * Copyright (c) 2014-2026 Simon Fraser University
 * Copyright (c) 2003-2026 John Willinsky
 * Distributed under the GNU GPL v3. For full terms see the file docs/COPYING.
 *
 * Turnstile plugin settings (site administrators only)
 *}
<script src="{$keyCheckScriptUrl|escape}"></script>
<script>
	$(function() {ldelim}
		var form = document.getElementById('turnstileSettingsForm');
		// Attached before the form handler, so the keys are checked first.
		pkpTurnstileKeyCheck.attach(form, {$keyCheckConfig}, window);
		$(form).pkpHandler('$.pkp.controllers.form.AjaxFormHandler');
	{rdelim});
</script>

<form class="pkp_form" id="turnstileSettingsForm" method="post" action="{url router=\PKP\core\PKPApplication::ROUTE_COMPONENT op="manage" category="generic" plugin=$pluginName verb="settings" save=true}">
	{csrf}
	<input type="hidden" name="keyCheckToken" value="">
	<input type="hidden" name="keyCheckError" value="">
	{include file="common/formErrors.tpl"}
	{include file="controllers/notification/inPlaceNotification.tpl" notificationId="turnstileSettingsFormNotification"}

	<div class="pkp_notification" id="turnstileConflictRequirement">
		{include file="controllers/notification/inPlaceNotificationContent.tpl" notificationId="turnstileConflictRequirementContent" notificationStyleClass="notifyInfo" notificationContents={translate key="plugins.generic.turnstile.settings.conflictRequirement"}}
	</div>

	{foreach from=$conflictWarnings item=conflictWarning name=conflictWarnings}
		<div class="pkp_notification" id="turnstileConflictWarning{$smarty.foreach.conflictWarnings.iteration}">
			{include file="controllers/notification/inPlaceNotificationContent.tpl" notificationId="turnstileConflictWarningContent{$smarty.foreach.conflictWarnings.iteration}" notificationStyleClass="notifyWarning" notificationContents=$conflictWarning|escape}
		</div>
	{/foreach}

	{if $testKeysSaved}
		<div class="pkp_notification" id="turnstileTestKeysWarning">
			{include file="controllers/notification/inPlaceNotificationContent.tpl" notificationId="turnstileTestKeysWarningContent" notificationStyleClass="notifyWarning" notificationContents={translate key="plugins.generic.turnstile.settings.testKeys"}}
		</div>
	{/if}

	<div id="description">{translate key="plugins.generic.turnstile.settings.description"}</div>
	<p id="turnstileKeyCheckDescription">{translate key="plugins.generic.turnstile.settings.keyCheck.description"}</p>

	{fbvFormArea id="turnstileSettingsFormArea"}
		{fbvFormSection title="plugins.generic.turnstile.settings.siteKey" required=true}
			{fbvElement type="text" id="siteKey" value=$siteKey required=true}
		{/fbvFormSection}

		{if $secretKeySaved}
			{assign var="secretKeyDescription" value="plugins.generic.turnstile.settings.secretKey.saved"}
		{else}
			{assign var="secretKeyDescription" value=""}
		{/if}
		{fbvFormSection title="plugins.generic.turnstile.settings.secretKey" description=$secretKeyDescription required=!$secretKeySaved}
			{fbvElement type="text" password=true id="secretKey" value="" required=!$secretKeySaved}
		{/fbvFormSection}

		{fbvFormSection title="plugins.generic.turnstile.settings.forms" list=true}
			{fbvElement type="checkbox" id="captchaOnLogin" value="1" checked=$captchaOnLogin label="plugins.generic.turnstile.settings.captchaOnLogin"}
			{fbvElement type="checkbox" id="captchaOnRegister" value="1" checked=$captchaOnRegister label="plugins.generic.turnstile.settings.captchaOnRegister"}
			{fbvElement type="checkbox" id="captchaOnLostPassword" value="1" checked=$captchaOnLostPassword label="plugins.generic.turnstile.settings.captchaOnLostPassword"}
		{/fbvFormSection}

		{fbvFormSection list=true}
			{fbvElement type="checkbox" id="enforceHostname" value="1" checked=$enforceHostname label="plugins.generic.turnstile.settings.enforceHostname"}
		{/fbvFormSection}
	{/fbvFormArea}

	<div class="pkp_turnstile_keyCheck"></div>

	{fbvFormButtons submitDisabled=!empty($conflictWarnings)}

	<p><span class="formRequired">{translate key="common.requiredField"}</span></p>
</form>
