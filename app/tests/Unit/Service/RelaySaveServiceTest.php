<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Tests\Unit\Service;

use OCA\BetterOffice\Db\Session;
use OCA\BetterOffice\Db\SessionMapper;
use OCA\BetterOffice\Service\ConflictService;
use OCA\BetterOffice\Service\Document;
use OCA\BetterOffice\Service\DocumentService;
use OCA\BetterOffice\Service\FileAccessService;
use OCA\BetterOffice\Service\RelayRequestException;
use OCA\BetterOffice\Service\RelaySaveService;
use OCA\BetterOffice\Service\RoomService;
use OCA\BetterOffice\Service\StaleEtagException;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventDispatcher;
use OCP\Files\File;
use OCP\Log\Audit\CriticalActionPerformedEvent;
use PHPUnit\Framework\TestCase;

class RelaySaveServiceTest extends TestCase {
	private const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
	private const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
	private const ROOM = 'room-for-file-1';

	private DocumentService $documents;
	private FileAccessService $fileAccess;
	private SessionMapper $sessions;
	private RoomService $rooms;
	private ConflictService $conflicts;
	private IEventDispatcher $events;

	protected function setUp(): void {
		$this->documents = $this->createStub(DocumentService::class);
		$this->fileAccess = $this->createStub(FileAccessService::class);
		$this->sessions = $this->createStub(SessionMapper::class);
		$this->rooms = $this->createStub(RoomService::class);
		$this->conflicts = $this->createStub(ConflictService::class);
		$this->events = $this->createStub(IEventDispatcher::class);
		$this->rooms->method('instanceId')->willReturn('instance-1');
		$this->rooms->method('computeRoomId')->willReturn(self::ROOM);
		$this->sessions->method('findByIdentity')->willReturn($this->session());
		$this->documents->method('read')->willReturn(new Document(
			content: 'bytes', etag: 'etag-1', mimeType: self::DOCX, fileName: 'a.docx',
		));
	}

	private function service(): RelaySaveService {
		return new RelaySaveService($this->documents, $this->fileAccess, $this->sessions, $this->rooms, $this->conflicts, $this->events);
	}

	/** @return array<string, mixed> */
	private function requestClaims(string $purpose = 'save', int $fid = 1, string $roomId = self::ROOM): array {
		return ['purpose' => $purpose, 'sub' => 'alice', 'fid' => $fid, 'roomId' => $roomId, 'exp' => 2_000_000_000];
	}

	/** @return array<string, mixed> */
	private function leaseClaims(int $fence = 2, string $roomId = self::ROOM): array {
		return ['roomId' => $roomId, 'holder' => 'relay-worker', 'fence' => $fence, 'exp' => 2_000_000_000];
	}

	private function fileOfType(string $mime): File {
		$file = $this->createStub(File::class);
		$file->method('getMimeType')->willReturn($mime);
		$file->method('getEtag')->willReturn('etag-external');

		return $file;
	}

	private function session(): Session {
		$session = new Session();
		$session->setId(7);
		$session->setEpoch(0);
		$session->setSavedEtag('etag-saved');

		return $session;
	}

	private function assertRefused(string $reason, callable $call): void {
		try {
			$call();
			self::fail("expected the relay request to be refused with {$reason}");
		} catch (RelayRequestException $error) {
			self::assertSame($reason, $error->reason);
		}
	}

	public function testReadSourceReturnsTheDocumentForTheRoomsOwnFile(): void {
		$document = $this->service()->readSource(1, $this->requestClaims('source'));

		self::assertSame('etag-1', $document->etag);
	}

	public function testReadSourceRefusesARequestForAnotherFile(): void {
		$documents = $this->createMock(DocumentService::class);
		$documents->expects(self::never())->method('read');
		$this->documents = $documents;

		$this->assertRefused('wrong-file', fn () => $this->service()->readSource(2, $this->requestClaims('source', fid: 1)));
	}

	public function testReadSourceRefusesARoomThatDoesNotBelongToTheFile(): void {
		$this->assertRefused('wrong-room', fn () => $this->service()->readSource(
			1,
			$this->requestClaims('source', roomId: 'some-other-room'),
		));
	}

	public function testReadSourceRefusesASaveToken(): void {
		$this->assertRefused('wrong-purpose', fn () => $this->service()->readSource(1, $this->requestClaims('save')));
	}

	public function testASaveKeepsTheXlsxSeedSoAJoinerOfTheLiveRoomOpensTheBaseItWasBuiltFrom(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::XLSX));
		$sessions = $this->createMock(SessionMapper::class);
		$sessions->method('findByIdentity')->willReturn($this->session());
		$sessions->method('advanceSaveFence')->willReturn(true);
		$sessions->expects(self::never())->method('clearSeed');
		$this->sessions = $sessions;
		$this->documents->method('save')->willReturn('etag-2');

		$this->service()->save(1, $this->requestClaims(), $this->leaseClaims(2), 'content');
	}

	public function testClearingAnEmptiedXlsxRoomsSeedRecordsTheFenceAndTheActor(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::XLSX));
		$sessions = $this->createMock(SessionMapper::class);
		$sessions->method('findByIdentity')->willReturn($this->session());
		$sessions->expects(self::once())->method('advanceSaveFence')->with(7, 2)->willReturn(true);
		$sessions->expects(self::once())->method('clearSeed')->with(7);
		$this->sessions = $sessions;
		$this->expectAudit(['fileId' => 1, 'actor' => 'alice', 'roomId' => self::ROOM]);

		$this->service()->clearSeed(1, $this->requestClaims(), $this->leaseClaims(2));
	}

	public function testClearingTheSeedRefusesAStaleLeaseBeforeTouchingIt(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::XLSX));
		$sessions = $this->createMock(SessionMapper::class);
		$sessions->method('findByIdentity')->willReturn($this->session());
		$sessions->method('advanceSaveFence')->willReturn(false);
		$sessions->expects(self::never())->method('clearSeed');
		$this->sessions = $sessions;

		$this->assertRefused('stale-lease', fn () => $this->service()->clearSeed(1, $this->requestClaims(), $this->leaseClaims(1)));
	}

	public function testClearingTheSeedOfADocxRoomKeepsIt(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$sessions = $this->createMock(SessionMapper::class);
		$sessions->method('findByIdentity')->willReturn($this->session());
		$sessions->method('advanceSaveFence')->willReturn(true);
		$sessions->expects(self::never())->method('clearSeed');
		$this->sessions = $sessions;

		$this->service()->clearSeed(1, $this->requestClaims(), $this->leaseClaims(2));
	}

	public function testADocxSaveKeepsItsSeedBecauseDocxHasNoBaseCheck(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$sessions = $this->createMock(SessionMapper::class);
		$sessions->method('findByIdentity')->willReturn($this->session());
		$sessions->method('advanceSaveFence')->willReturn(true);
		$sessions->expects(self::never())->method('clearSeed');
		$this->sessions = $sessions;
		$this->documents->method('save')->willReturn('etag-2');

		$this->service()->save(1, $this->requestClaims(), $this->leaseClaims(2), 'content');
	}

	public function testAConflictKeepsTheSeedBecauseNothingWasWritten(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$sessions = $this->createMock(SessionMapper::class);
		$sessions->method('findByIdentity')->willReturn($this->session());
		$sessions->method('advanceSaveFence')->willReturn(true);
		$sessions->expects(self::never())->method('clearSeed');
		$this->sessions = $sessions;
		$this->documents->method('save')->willThrowException(new StaleEtagException('changed'));

		$this->expectException(StaleEtagException::class);
		$this->service()->save(1, $this->requestClaims(), $this->leaseClaims(2), 'content');
	}

	public function testSaveRecordsTheLeaseFenceAndWritesThroughTheDocumentService(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$sessions = $this->createMock(SessionMapper::class);
		$sessions->method('findByIdentity')->willReturn($this->session());
		$sessions->expects(self::once())->method('advanceSaveFence')->with(7, 2)->willReturn(true);
		$this->sessions = $sessions;
		$documents = $this->createMock(DocumentService::class);
		$documents->expects(self::once())->method('save')->with('alice', 1, 'content', 'etag-saved')->willReturn('etag-2');
		$this->documents = $documents;

		$etag = $this->service()->save(1, $this->requestClaims(), $this->leaseClaims(2), 'content');

		self::assertSame('etag-2', $etag);
	}

	public function testSaveRefusesALeaseOlderThanTheOneTheAppAlreadyAccepted(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$this->sessions->method('findByIdentity')->willReturn($this->session());
		$this->sessions->method('advanceSaveFence')->willReturn(false);
		$documents = $this->createMock(DocumentService::class);
		$documents->expects(self::never())->method('save');
		$this->documents = $documents;

		$this->assertRefused('stale-lease', fn () => $this->service()->save(
			1, $this->requestClaims(), $this->leaseClaims(1), 'content',
		));
	}

	public function testSaveRefusesALeaseIssuedForAnotherRoomBeforeTouchingTheFence(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$sessions = $this->createMock(SessionMapper::class);
		$sessions->method('findByIdentity')->willReturn($this->session());
		$sessions->expects(self::never())->method('advanceSaveFence');
		$this->sessions = $sessions;

		$this->assertRefused('wrong-room', fn () => $this->service()->save(
			1, $this->requestClaims(), $this->leaseClaims(2, 'some-other-room'), 'content',
		));
	}

	public function testSaveRefusesAFileWithNoSessionRow(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$this->sessions->method('findByIdentity')->willThrowException(new DoesNotExistException('none'));

		$this->assertRefused('no-session', fn () => $this->service()->save(
			1, $this->requestClaims(), $this->leaseClaims(2), 'content',
		));
	}

	public function testSaveLetsAStaleEtagReachTheCaller(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$this->sessions->method('findByIdentity')->willReturn($this->session());
		$this->sessions->method('advanceSaveFence')->willReturn(true);
		$this->documents = $this->createStub(DocumentService::class);
		$this->documents->method('save')->willThrowException(new StaleEtagException('changed'));

		$this->expectException(StaleEtagException::class);
		$this->service()->save(1, $this->requestClaims(), $this->leaseClaims(2), 'content');
	}

	public function testSaveRecordsAConflictCopyWithTheExternalEtagWhenTheFileChangedOutside(): void {
		$file = $this->createStub(File::class);
		$file->method('getMimeType')->willReturn(self::DOCX);
		$file->method('getEtag')->willReturn('etag-external');
		$this->fileAccess->method('getWritableFile')->willReturn($file);
		$this->conflicts = $this->createMock(ConflictService::class);
		$this->sessions->method('findByIdentity')->willReturn($this->session());
		$this->sessions->method('advanceSaveFence')->willReturn(true);
		$this->documents = $this->createStub(DocumentService::class);
		$this->documents->method('save')->willThrowException(new StaleEtagException('changed'));

		$this->conflicts->expects(self::once())
			->method('record')
			->with(self::isInstanceOf(Session::class), $file, 'content', 'etag-saved', 'etag-external');

		$this->expectException(StaleEtagException::class);
		$this->service()->save(1, $this->requestClaims(), $this->leaseClaims(2), 'content');
	}

	/** @param array<string, string|int> $expected */
	private function expectAudit(array $expected): void {
		$this->events = $this->createMock(IEventDispatcher::class);
		$this->events->expects(self::once())->method('dispatchTyped')->with(self::callback(
			fn (Event $event): bool => $event instanceof CriticalActionPerformedEvent
				&& $event->getParameters() === $expected
				&& substr_count($event->getLogMessage(), '%s') === count($expected)
				&& str_contains(vsprintf($event->getLogMessage(), array_values($event->getParameters())), 'actor alice'),
		));
	}

	public function testASaveIsAuditedWithItsActorFileAndBothEtags(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$this->sessions->method('advanceSaveFence')->willReturn(true);
		$documents = $this->createStub(DocumentService::class);
		$documents->method('save')->willReturn('etag-2');
		$this->documents = $documents;
		$this->expectAudit(['fileId' => 1, 'actor' => 'alice', 'roomId' => self::ROOM, 'previousEtag' => 'etag-saved', 'etag' => 'etag-2']);

		$this->service()->save(1, $this->requestClaims(), $this->leaseClaims(2), 'content');
	}

	public function testAConflictIsAuditedWithItsActorAndBothEtags(): void {
		$file = $this->createStub(File::class);
		$file->method('getMimeType')->willReturn(self::DOCX);
		$file->method('getEtag')->willReturn('etag-external');
		$this->fileAccess->method('getWritableFile')->willReturn($file);
		$this->sessions->method('advanceSaveFence')->willReturn(true);
		$this->documents = $this->createStub(DocumentService::class);
		$this->documents->method('save')->willThrowException(new StaleEtagException('changed'));
		$this->expectAudit(['fileId' => 1, 'actor' => 'alice', 'roomId' => self::ROOM, 'expectedEtag' => 'etag-saved', 'externalEtag' => 'etag-external']);

		$this->expectException(StaleEtagException::class);
		$this->service()->save(1, $this->requestClaims(), $this->leaseClaims(2), 'content');
	}

	public function testARefusedSaveLeavesNoAuditEntry(): void {
		$this->fileAccess->method('getWritableFile')->willReturn($this->fileOfType(self::DOCX));
		$this->sessions->method('advanceSaveFence')->willReturn(false);
		$this->events = $this->createMock(IEventDispatcher::class);
		$this->events->expects(self::never())->method('dispatchTyped');

		$this->assertRefused('stale-lease', fn () => $this->service()->save(1, $this->requestClaims(), $this->leaseClaims(2), 'content'));
	}
}
