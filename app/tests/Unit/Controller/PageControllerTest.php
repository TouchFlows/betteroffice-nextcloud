<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Tests\Unit\Controller;

use OCA\BetterOffice\Controller\PageController;
use OCP\IRequest;
use OCP\IURLGenerator;
use PHPUnit\Framework\TestCase;

class PageControllerTest extends TestCase {
	public function testTheMenuEntryLeadsToFiles(): void {
		$urlGenerator = $this->createMock(IURLGenerator::class);
		$urlGenerator->expects(self::once())
			->method('linkToRouteAbsolute')
			->with('files.view.index')
			->willReturn('https://cloud.example.com/apps/files/');

		$response = (new PageController('touchflows_betteroffice', $this->createStub(IRequest::class), $urlGenerator))->index();

		self::assertSame('https://cloud.example.com/apps/files/', $response->getRedirectURL());
	}
}
