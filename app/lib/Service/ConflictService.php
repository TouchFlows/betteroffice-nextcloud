<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

use OCA\BetterOffice\Db\Conflict;
use OCA\BetterOffice\Db\ConflictMapper;
use OCA\BetterOffice\Db\Session;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\DB\Exception as DBException;
use OCP\Files\File;
use OCP\Files\Folder;

/**
 * Recoverable conflict copies (PLAN.md §9.5). When a room's save is refused
 * because the file changed outside the editor, the collaborative state is
 * written beside the original as a new Nextcloud file, named the way
 * Nextcloud names its own conflicts ("name (2).docx"). The original is never
 * replaced here.
 */
class ConflictService {
	public function __construct(
		private ConflictMapper $conflicts,
		private ITimeFactory $time,
	) {
	}

	/** The conflict this session is waiting on, if any. */
	public function findOpenForSession(int $sessionId): ?Conflict {
		try {
			return $this->conflicts->findOpenBySessionId($sessionId);
		} catch (DoesNotExistException) {
			return null;
		}
	}

	/**
	 * Records one conflict per external change. A retry of the same refused
	 * save finds the existing row and creates nothing.
	 *
	 * @throws \RuntimeException if the original file has no parent folder
	 */
	public function record(Session $session, File $original, string $content, string $expectedEtag, string $externalEtag): void {
		try {
			$this->conflicts->findBySessionAndExternalEtag($session->getId(), $externalEtag);
			return;
		} catch (DoesNotExistException) {
			// First refusal for this external change; create the copy below.
		}

		$folder = $original->getParent();
		if (!$folder instanceof Folder) {
			throw new \RuntimeException("File {$original->getId()} has no folder to hold a conflict copy");
		}
		$copy = $folder->newFile($folder->getNonExistingName($original->getName()), $content);

		$conflict = new Conflict();
		$conflict->setSessionId($session->getId());
		$conflict->setOriginalEtag($expectedEtag);
		$conflict->setExternalEtag($externalEtag);
		$conflict->setConflictFileId($copy->getId());
		$conflict->setStatus('open');
		$conflict->setCreatedAt($this->time->now());

		try {
			$this->conflicts->insert($conflict);
		} catch (DBException $exception) {
			// Two refusals of the same change raced; the other one's copy stands.
			$copy->delete();
			if ($exception->getReason() !== DBException::REASON_CONSTRAINT_VIOLATION) {
				throw $exception;
			}
		}
	}
}
