<?php
/** @var \OCP\IL10N $l */
// @nextcloud/vite-config names the built chunk "betteroffice-nextcloud-main.mjs" --
// JSResourceLocator looks for the exact filename passed, app-id prefix included.
\OCP\Util::addScript('betteroffice-nextcloud', 'betteroffice-nextcloud-main');
\OCP\Util::addStyle('betteroffice-nextcloud', 'style');
?>
<div id="betteroffice-app"></div>
