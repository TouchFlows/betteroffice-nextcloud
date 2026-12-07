<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Tests\Unit\Service;

use OCA\BetterOffice\Db\Conflict;
use OCA\BetterOffice\Db\ConflictMapper;
use OCA\BetterOffice\Db\Session;
use OCA\BetterOffice\Service\ConflictService;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\DB\Exception as DBException;
use OCP\Files\File;
use OCP\Files\Folder;
use PHPUnit\Framework\Attributes\AllowMockObjectsWithoutExpectations;
use PHPUnit\Framework\TestCase;

/** Throws with a specific reason: the shipped `OCP\DB\Exception` stub always returns null from getReason(). */
class ConflictConstraintViolationException extends DBException {
	public function getReason(): ?int {
		return self::REASON_CONSTRAINT_VIOLATION;
	}
}

class ConflictServiceTest extends TestCase {
	private ConflictMapper $conflicts;
	private Folder $folder;
	private File $original;
	private Session $session;
	private ConflictService $service;

	protected function setUp(): void {
		$this->conflicts = $this->createMock(ConflictMapper::class);
		$this->conflicts->method('findBySessionAndExternalEtag')->willThrowException(new DoesNotExistException('none'));

		$time = $this->createStub(ITimeFactory::class);
		$time->method('now')->willReturn(new \DateTimeImmutable('2026-12-07T10:00:00+00:00'));

		$this->folder = $this->createMock(Folder::class);
		$this->folder->method('getNonExistingName')->with('demo.docx')->willReturn('demo (2).docx');

		$this->original = $this->createStub(File::class);
		$this->original->method('getParent')->willReturn($this->folder);
		$this->original->method('getName')->willReturn('demo.docx');
		$this->original->method('getId')->willReturn(42);

		$this->session = new Session();
		$this->session->setId(7);

		$this->service = new ConflictService($this->conflicts, $time);
	}

	public function testRecordWritesACopyBesideTheOriginalWithNextcloudsName(): void {
		$copy = $this->createStub(File::class);
		$copy->method('getId')->willReturn(99);
		$this->folder->expects(self::once())
			->method('newFile')
			->with('demo (2).docx', 'collaborative bytes')
			->willReturn($copy);

		$this->conflicts->expects(self::once())
			->method('insert')
			->with(self::callback(function (Conflict $conflict): bool {
				self::assertSame(7, $conflict->getSessionId());
				self::assertSame('etag-1', $conflict->getOriginalEtag());
				self::assertSame('etag-external', $conflict->getExternalEtag());
				self::assertSame(99, $conflict->getConflictFileId());
				self::assertSame('open', $conflict->getStatus());
				return true;
			}))
			->willReturnArgument(0);

		$this->service->record($this->session, $this->original, 'collaborative bytes', 'etag-1', 'etag-external');
	}

	#[AllowMockObjectsWithoutExpectations]
	public function testRecordCreatesNothingForAnExternalChangeAlreadyRecorded(): void {
		$existing = new Conflict();
		$this->conflicts = $this->createMock(ConflictMapper::class);
		$this->conflicts->method('findBySessionAndExternalEtag')->willReturn($existing);
		$this->conflicts->expects(self::never())->method('insert');
		$this->folder->expects(self::never())->method('newFile');

		$this->service = new ConflictService($this->conflicts, $this->createStub(ITimeFactory::class));
		$this->service->record($this->session, $this->original, 'collaborative bytes', 'etag-1', 'etag-external');
	}

	#[AllowMockObjectsWithoutExpectations]
	public function testRecordDeletesItsCopyWhenAConcurrentRefusalRecordedTheSameChangeFirst(): void {
		$copy = $this->createMock(File::class);
		$copy->method('getId')->willReturn(99);
		$copy->expects(self::once())->method('delete');
		$this->folder->method('newFile')->willReturn($copy);
		$this->conflicts->method('insert')->willThrowException(new ConflictConstraintViolationException('duplicate'));

		$this->service->record($this->session, $this->original, 'collaborative bytes', 'etag-1', 'etag-external');
	}
}
