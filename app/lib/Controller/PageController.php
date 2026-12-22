<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Controller;

use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\RedirectResponse;
use OCP\IRequest;
use OCP\IURLGenerator;

class PageController extends Controller {
	public function __construct(
		string $appName,
		IRequest $request,
		private IURLGenerator $urlGenerator,
	) {
		parent::__construct($appName, $request);
	}

	/** Documents are opened from Files, so the app menu entry leads there. */
	#[NoCSRFRequired]
	#[NoAdminRequired]
	public function index(): RedirectResponse {
		return new RedirectResponse($this->urlGenerator->linkToRouteAbsolute('files.view.index'));
	}
}
