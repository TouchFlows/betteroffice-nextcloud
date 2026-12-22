<?php
/** @var \OCP\IL10N $l */
// @nextcloud/vite-config names the built chunk "touchflows_betteroffice-main.mjs" --
// JSResourceLocator looks for the exact filename passed, app-id prefix included.
\OCP\Util::addScript('touchflows_betteroffice', 'touchflows_betteroffice-main');
\OCP\Util::addStyle('touchflows_betteroffice', 'style');
?>
<div id="betteroffice-app"></div>
