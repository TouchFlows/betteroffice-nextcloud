<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

use OCA\BetterOffice\Db\ConflictMapper;
use OCA\BetterOffice\Db\Session;
use OCA\BetterOffice\Db\SessionMapper;
use OCP\Files\File;
use OCP\Files\Folder;

/**
 * The user's decision on a recorded conflict (PLAN.md §9.5): replace the
 * original with the recovered copy, or keep the original and leave the copy
 * where it is. Nothing replaces the original except this explicit choice, and
 * the user must be able to write the original.
 */
class ConflictResolutionService {
	public const DECISION_REPLACE = 'replace';
	public const DECISION_KEEP = 'keep';

	public function __construct(
		private ConflictMapper $conflicts,
		private SessionMapper $sessions,
		private FileAccessService $fileAccess,
		private DocumentService $documents,
		private RoomService $rooms,
	) {
	}

	/**
	 * @throws \InvalidArgumentException for an unknown decision
	 * @throws ConflictAlreadyResolvedException
	 * @throws StaleEtagException if the original changed again since this request read it
	 * @throws FileAccessException
	 */
	public function resolve(string $userId, int $conflictId, string $decision): void {
		if ($decision !== self::DECISION_REPLACE && $decision !== self::DECISION_KEEP) {
			throw new \InvalidArgumentException("Unknown conflict decision: {$decision}");
		}

		$conflict = $this->conflicts->findById($conflictId);
		if ($conflict->getStatus() !== 'open') {
			throw new ConflictAlreadyResolvedException("Conflict {$conflictId} is already {$conflict->getStatus()}");
		}

		$session = $this->sessions->findById($conflict->getSessionId());
		$original = $this->fileAccess->getWritableFile($userId, $session->getFileId());

		if ($decision === self::DECISION_REPLACE) {
			$copy = $this->copyFor($original, $conflict->getConflictFileId());
			$etag = $this->documents->save($userId, $session->getFileId(), $copy->getContent(), $original->getEtag());
			$conflict->setStatus('replaced');
		} else {
			$etag = $original->getEtag();
			$conflict->setStatus('kept');
		}

		// Participants re-seed from the decided file in a new room, so nothing from the old room carries over.
		$this->startNewEpoch($session, $etag);
		$this->conflicts->update($conflict);
	}

	private function startNewEpoch(Session $session, string $etag): void {
		$epoch = $session->getEpoch() + 1;
		$session->setEpoch($epoch);
		$session->setRoomId($this->rooms->computeRoomId($session->getInstanceId(), $session->getFileId(), $session->getFormat(), $epoch));
		$session->setSeed(null);
		$session->setInitialEtag($etag);
		$session->setSavedEtag($etag);
		$session->setStatus('active');
		$this->sessions->update($session);
	}

	/** @throws FileNotFoundException */
	private function copyFor(File $original, int $copyId): File {
		$folder = $original->getParent();
		if (!$folder instanceof Folder) {
			throw new FileNotFoundException("File {$original->getId()} has no folder holding its conflict copy");
		}
		$copy = $folder->getById($copyId)[0] ?? null;
		if (!$copy instanceof File) {
			throw new FileNotFoundException("Conflict copy {$copyId} is missing");
		}

		return $copy;
	}
}
