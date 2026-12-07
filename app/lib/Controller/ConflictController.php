<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Controller;

use OCA\BetterOffice\Service\ConflictAlreadyResolvedException;
use OCA\BetterOffice\Service\ConflictResolutionService;
use OCA\BetterOffice\Service\FileAccessDeniedException;
use OCA\BetterOffice\Service\FileNotFoundException;
use OCA\BetterOffice\Service\StaleEtagException;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\IUserSession;

/**
 * The user's decision on a conflict (PLAN.md §9.5). Browser-initiated, so
 * CSRF stays enforced; the decision is only honoured for a user who can write
 * the original file.
 */
class ConflictController extends Controller {
	public function __construct(
		string $appName,
		IRequest $request,
		private IUserSession $userSession,
		private ConflictResolutionService $resolution,
	) {
		parent::__construct($appName, $request);
	}

	#[NoAdminRequired]
	public function resolve(int $conflictId): JSONResponse {
		$userId = $this->userSession->getUser()?->getUID();
		if ($userId === null) {
			return new JSONResponse(['message' => 'Not authenticated'], Http::STATUS_UNAUTHORIZED);
		}

		$decision = (string)$this->request->getParam('decision', '');
		try {
			$this->resolution->resolve($userId, $conflictId, $decision);
		} catch (\InvalidArgumentException) {
			return new JSONResponse(['message' => 'decision must be replace or keep'], Http::STATUS_BAD_REQUEST);
		} catch (DoesNotExistException|FileNotFoundException) {
			return new JSONResponse(['message' => 'Not found'], Http::STATUS_NOT_FOUND);
		} catch (FileAccessDeniedException) {
			return new JSONResponse(['message' => 'Forbidden'], Http::STATUS_FORBIDDEN);
		} catch (ConflictAlreadyResolvedException) {
			return new JSONResponse(['message' => 'This conflict was already decided'], Http::STATUS_CONFLICT);
		} catch (StaleEtagException) {
			return new JSONResponse(['message' => 'The file changed again; review the copy and decide again'], Http::STATUS_CONFLICT);
		}

		return new JSONResponse(['status' => $decision === ConflictResolutionService::DECISION_REPLACE ? 'replaced' : 'kept']);
	}
}
