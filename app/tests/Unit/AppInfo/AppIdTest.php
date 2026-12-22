<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Tests\Unit\AppInfo;

use OCA\BetterOffice\AppInfo\Application;
use PHPUnit\Framework\TestCase;

class AppIdTest extends TestCase {
	public function testInfoXmlDeclaresTheAppIdEverywhere(): void {
		$info = simplexml_load_file(__DIR__ . '/../../../appinfo/info.xml');

		self::assertNotFalse($info);
		self::assertSame(Application::APP_ID, (string)$info->id);
		self::assertSame(Application::APP_ID, (string)$info->navigations->navigation->id);
		self::assertSame(Application::APP_ID . '.page.index', (string)$info->navigations->navigation->route);
	}

	/**
	 * The pattern and length are the App Store schema's (info.xsd, type "id").
	 * Nextcloud itself accepts a hyphen, so only the store would reject it.
	 */
	public function testAppIdIsAcceptedByTheAppStore(): void {
		self::assertMatchesRegularExpression('/^[a-z]+[a-z0-9_]*[a-z0-9]+$/D', Application::APP_ID);
		self::assertLessThanOrEqual(32, strlen(Application::APP_ID));
	}
}
