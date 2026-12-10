<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

use OCA\BetterOffice\Db\Session;
use OCA\BetterOffice\Db\SessionMapper;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\EventDispatcher\IEventDispatcher;
use OCP\Log\Audit\CriticalActionPerformedEvent;

/**
 * The app side of the relay's save (PLAN.md §9.2-9.3). The relay reads the
 * original and writes the serialized room through here, and this service is
 * the only code that writes the file on the relay's behalf: it rechecks the
 * acting user's permissions, binds both tokens to this file and room, and
 * records each lease's fence before the write, so a previous leader's write
 * is refused even if the relay's own record lags.
 *
 * Open risk, accepted: the ETag check and the write are not atomic (see
 * DocumentService::save()), so a concurrent write to the file in that window
 * can be overwritten. The fence bounds which leader may write; it does not
 * close that window. PLAN.md §9.3 step 4 describes the fix.
 */
class RelaySaveService {
	public function __construct(
		private DocumentService $documents,
		private FileAccessService $fileAccess,
		private SessionMapper $sessions,
		private RoomService $rooms,
		private ConflictService $conflicts,
		private IEventDispatcher $events,
	) {
	}

	/**
	 * @param array<string, mixed> $requestClaims verified relay request claims with purpose `source`
	 * @throws RelayRequestException|FileAccessException|UnsupportedFileTypeException
	 */
	public function readSource(int $fileId, array $requestClaims): Document {
		$this->assertRequestFor($fileId, $requestClaims, 'source');
		$userId = (string)$requestClaims['sub'];

		$document = $this->documents->read($userId, $fileId);
		$this->assertRoomBelongsTo($fileId, (string)$requestClaims['roomId'], $document->mimeType, $this->epochFor($fileId, $document->mimeType));

		return $document;
	}

	/**
	 * @param array<string, mixed> $requestClaims verified relay request claims with purpose `save`
	 * @param array<string, mixed> $leaseClaims verified save-lease claims for this room
	 * @return string the new ETag
	 * @throws RelayRequestException|FileAccessException|StaleEtagException|UnsupportedFileTypeException
	 */
	public function save(int $fileId, array $requestClaims, array $leaseClaims, string $content): string {
		$this->assertRequestFor($fileId, $requestClaims, 'save');
		$userId = (string)$requestClaims['sub'];

		$file = $this->fileAccess->getWritableFile($userId, $fileId);
		$session = $this->findSession($fileId, $file->getMimeType());
		$this->assertRoomBelongsTo($fileId, (string)$leaseClaims['roomId'], $file->getMimeType(), $session->getEpoch());
		$fence = (int)$leaseClaims['fence'];
		if (!$this->sessions->advanceSaveFence($session->getId(), $fence)) {
			throw new RelayRequestException('stale-lease');
		}

		$previousEtag = $session->getSavedEtag();
		try {
			$etag = $this->documents->save($userId, $fileId, $content, $previousEtag);
		} catch (StaleEtagException $error) {
			// The file changed outside the room: keep the collaborative state as a copy, never overwrite (PLAN.md §9.5).
			$externalEtag = $this->fileAccess->getWritableFile($userId, $fileId)->getEtag();
			$this->conflicts->record($session, $file, $content, $previousEtag, $externalEtag);
			$this->audit('BetterOffice kept a room copy of file %s because it changed outside the room: actor %s, room %s, expected ETag %s, file ETag %s', [
				'fileId' => $fileId, 'actor' => $userId, 'roomId' => (string)$leaseClaims['roomId'],
				'expectedEtag' => $previousEtag, 'externalEtag' => $externalEtag,
			]);
			throw $error;
		}
		$this->audit('BetterOffice saved file %s: actor %s, room %s, ETag %s to %s', [
			'fileId' => $fileId, 'actor' => $userId, 'roomId' => (string)$leaseClaims['roomId'],
			'previousEtag' => $previousEtag, 'etag' => $etag,
		]);

		return $etag;
	}

	/**
	 * Clears an xlsx session's seed once its room has emptied after a save. The seed is the base the room was built
	 * from, which a live joiner must keep opening against; the relay calls this only when no editor is left, so the
	 * next opener builds from the saved file. Under the same lease and fence as a save.
	 * @param array<string, mixed> $requestClaims verified relay request claims with purpose `save`
	 * @param array<string, mixed> $leaseClaims verified save-lease claims for this room
	 * @throws RelayRequestException|FileAccessException|UnsupportedFileTypeException
	 */
	public function clearSeed(int $fileId, array $requestClaims, array $leaseClaims): void {
		$this->assertRequestFor($fileId, $requestClaims, 'save');
		$userId = (string)$requestClaims['sub'];

		$file = $this->fileAccess->getWritableFile($userId, $fileId);
		$session = $this->findSession($fileId, $file->getMimeType());
		$this->assertRoomBelongsTo($fileId, (string)$leaseClaims['roomId'], $file->getMimeType(), $session->getEpoch());
		if (!$this->sessions->advanceSaveFence($session->getId(), (int)$leaseClaims['fence'])) {
			throw new RelayRequestException('stale-lease');
		}
		if (FileAccessService::formatForMimeType($file->getMimeType()) !== 'xlsx') {
			return;
		}
		$this->sessions->clearSeed($session->getId());
		$this->audit('BetterOffice cleared the session seed of file %s: actor %s, room %s', [
			'fileId' => $fileId, 'actor' => $userId, 'roomId' => (string)$leaseClaims['roomId'],
		]);
	}

	/**
	 * admin_audit fills the message's %s placeholders with these values in key order, so the message and the keys must agree.
	 * @param array<string, string|int> $parameters ids and ETags only -- document content never enters the audit log
	 */
	private function audit(string $message, array $parameters): void {
		$this->events->dispatchTyped(new CriticalActionPerformedEvent($message, $parameters));
	}

	/** @param array<string, mixed> $claims */
	private function assertRequestFor(int $fileId, array $claims, string $purpose): void {
		if (($claims['purpose'] ?? null) !== $purpose) {
			throw new RelayRequestException('wrong-purpose');
		}
		if (($claims['fid'] ?? null) !== $fileId) {
			throw new RelayRequestException('wrong-file');
		}
		if (!isset($claims['sub']) || !is_string($claims['sub']) || $claims['sub'] === '') {
			throw new RelayRequestException('wrong-purpose');
		}
		if (!isset($claims['roomId']) || !is_string($claims['roomId'])) {
			throw new RelayRequestException('wrong-room');
		}
	}

	/** @throws RelayRequestException */
	private function assertRoomBelongsTo(int $fileId, string $roomId, string $mimeType, int $epoch): void {
		$format = FileAccessService::formatForMimeType($mimeType);
		if ($this->rooms->computeRoomId($this->rooms->instanceId(), $fileId, $format, $epoch) !== $roomId) {
			throw new RelayRequestException('wrong-room');
		}
	}

	/** A file with no session yet has no room to belong to, so epoch 0 is the only answer it can give. */
	private function epochFor(int $fileId, string $mimeType): int {
		$format = FileAccessService::formatForMimeType($mimeType);
		try {
			return $this->sessions->findByIdentity($this->rooms->instanceId(), $fileId, $format)->getEpoch();
		} catch (DoesNotExistException) {
			return 0;
		}
	}

	/** @throws RelayRequestException */
	private function findSession(int $fileId, string $mimeType): Session {
		$format = FileAccessService::formatForMimeType($mimeType);
		try {
			return $this->sessions->findByIdentity($this->rooms->instanceId(), $fileId, $format);
		} catch (DoesNotExistException) {
			throw new RelayRequestException('no-session');
		}
	}
}
