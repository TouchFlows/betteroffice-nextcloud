<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Tests\Unit\Service;

use OCA\BetterOffice\Db\Conflict;
use OCA\BetterOffice\Db\ConflictMapper;
use OCA\BetterOffice\Db\Session;
use OCA\BetterOffice\Db\SessionMapper;
use OCA\BetterOffice\Service\ConflictAlreadyResolvedException;
use OCA\BetterOffice\Service\ConflictResolutionService;
use OCA\BetterOffice\Service\DocumentService;
use OCA\BetterOffice\Service\FileAccessDeniedException;
use OCA\BetterOffice\Service\FileAccessService;
use OCA\BetterOffice\Service\FileNotFoundException;
use OCA\BetterOffice\Service\RoomService;
use OCP\Files\File;
use OCP\Files\Folder;
use PHPUnit\Framework\Attributes\AllowMockObjectsWithoutExpectations;
use PHPUnit\Framework\TestCase;

class ConflictResolutionServiceTest extends TestCase {
	private ConflictMapper $conflicts;
	private SessionMapper $sessions;
	private FileAccessService $fileAccess;
	private DocumentService $documents;
	private RoomService $rooms;
	private Session $session;
	private Folder $folder;
	private File $original;
	private Conflict $conflict;

	protected function setUp(): void {
		$this->conflict = new Conflict();
		$this->conflict->setId(3);
		$this->conflict->setSessionId(7);
		$this->conflict->setConflictFileId(99);
		$this->conflict->setStatus('open');

		$session = new Session();
		$session->setId(7);
		$session->setFileId(5);
		$session->setInstanceId('instance-1');
		$session->setFormat('docx');
		$session->setEpoch(0);
		$session->setRoomId('room-epoch-0');
		$session->setSeed('old seed');
		$this->session = $session;

		$this->rooms = $this->createStub(RoomService::class);
		$this->rooms->method('computeRoomId')->willReturn('room-epoch-1');

		$copy = $this->createStub(File::class);
		$copy->method('getContent')->willReturn('recovered bytes');

		$this->folder = $this->createMock(Folder::class);
		$this->folder->method('getById')->with(99)->willReturn([$copy]);

		$this->original = $this->createStub(File::class);
		$this->original->method('getId')->willReturn(5);
		$this->original->method('getEtag')->willReturn('etag-now');
		$this->original->method('getParent')->willReturn($this->folder);

		$this->conflicts = $this->createMock(ConflictMapper::class);
		$this->conflicts->method('findById')->with(3)->willReturn($this->conflict);
		$this->sessions = $this->createMock(SessionMapper::class);
		$this->sessions->method('findById')->with(7)->willReturn($session);
		$this->fileAccess = $this->createStub(FileAccessService::class);
		$this->fileAccess->method('getWritableFile')->willReturn($this->original);
		$this->documents = $this->createMock(DocumentService::class);
	}

	private function service(): ConflictResolutionService {
		return new ConflictResolutionService($this->conflicts, $this->sessions, $this->fileAccess, $this->documents, $this->rooms);
	}

	public function testReplaceWritesTheCopyOverTheOriginalAtItsCurrentEtagAndMarksTheConflict(): void {
		$this->documents->expects(self::once())
			->method('save')
			->with('alice', 5, 'recovered bytes', 'etag-now')
			->willReturn('etag-new');
		$this->conflicts->expects(self::once())
			->method('update')
			->with(self::callback(fn (Conflict $c): bool => $c->getStatus() === 'replaced'))
			->willReturnArgument(0);

		$this->service()->resolve('alice', 3, ConflictResolutionService::DECISION_REPLACE);
	}

	#[AllowMockObjectsWithoutExpectations]
	public function testADecisionStartsANewEpochWithANewRoomAndNoSeed(): void {
		$this->sessions = $this->createMock(SessionMapper::class);
		$this->sessions->method('findById')->with(7)->willReturn($this->session);
		$this->sessions->expects(self::once())
			->method('update')
			->with(self::callback(function (Session $session): bool {
				self::assertSame(1, $session->getEpoch());
				self::assertSame('room-epoch-1', $session->getRoomId());
				self::assertNull($session->getSeed());
				self::assertSame('etag-now', $session->getInitialEtag());
				self::assertSame('active', $session->getStatus());
				return true;
			}))
			->willReturnArgument(0);

		$this->service()->resolve('alice', 3, ConflictResolutionService::DECISION_KEEP);
	}

	public function testKeepLeavesTheOriginalAndTheCopyAlone(): void {
		$this->documents->expects(self::never())->method('save');
		$this->folder->expects(self::never())->method('getById');
		$this->conflicts->expects(self::once())
			->method('update')
			->with(self::callback(fn (Conflict $c): bool => $c->getStatus() === 'kept'))
			->willReturnArgument(0);

		$this->service()->resolve('alice', 3, ConflictResolutionService::DECISION_KEEP);
	}

	public function testAConflictAlreadyDecidedCannotBeDecidedAgain(): void {
		$this->conflict->setStatus('replaced');
		$this->documents->expects(self::never())->method('save');

		$this->expectException(ConflictAlreadyResolvedException::class);
		$this->service()->resolve('alice', 3, ConflictResolutionService::DECISION_REPLACE);
	}

	public function testAnUnknownDecisionChangesNothing(): void {
		$this->documents->expects(self::never())->method('save');

		$this->expectException(\InvalidArgumentException::class);
		$this->service()->resolve('alice', 3, 'overwrite-everything');
	}

	public function testAUserWhoCannotWriteTheOriginalCannotDecide(): void {
		$this->fileAccess = $this->createStub(FileAccessService::class);
		$this->fileAccess->method('getWritableFile')->willThrowException(new FileAccessDeniedException('no'));
		$this->documents->expects(self::never())->method('save');
		$this->conflicts->expects(self::never())->method('update');

		$this->expectException(FileAccessDeniedException::class);
		$this->service()->resolve('bob', 3, ConflictResolutionService::DECISION_REPLACE);
	}

	#[AllowMockObjectsWithoutExpectations]
	public function testReplaceRefusesWhenTheCopyIsMissing(): void {
		$this->folder = $this->createMock(Folder::class);
		$this->folder->method('getById')->willReturn([]);
		$this->original = $this->createStub(File::class);
		$this->original->method('getId')->willReturn(5);
		$this->original->method('getEtag')->willReturn('etag-now');
		$this->original->method('getParent')->willReturn($this->folder);
		$this->fileAccess = $this->createStub(FileAccessService::class);
		$this->fileAccess->method('getWritableFile')->willReturn($this->original);
		$this->documents->expects(self::never())->method('save');

		$this->expectException(FileNotFoundException::class);
		$this->service()->resolve('alice', 3, ConflictResolutionService::DECISION_REPLACE);
	}
}
