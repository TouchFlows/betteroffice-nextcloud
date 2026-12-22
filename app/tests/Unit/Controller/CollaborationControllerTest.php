<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Tests\Unit\Controller;

use OCA\BetterOffice\Controller\CollaborationController;
use OCA\BetterOffice\Db\Session;
use OCA\BetterOffice\Service\ConflictService;
use OCA\BetterOffice\Service\Document;
use OCA\BetterOffice\Service\DocumentService;
use OCA\BetterOffice\Service\FileAccessService;
use OCA\BetterOffice\Service\RelaySeedException;
use OCA\BetterOffice\Service\RelaySeedService;
use OCA\BetterOffice\Service\RoomService;
use OCP\AppFramework\Http;
use OCP\Files\File;
use OCP\IRequest;
use OCP\IURLGenerator;
use OCP\IUser;
use OCP\IUserSession;
use PHPUnit\Framework\TestCase;

class CollaborationControllerTest extends TestCase {
	/**
	 * Presence (PLAN.md §8.6) is only trustworthy if the identity in the token
	 * comes from the authenticated Nextcloud user, so the token -- not the
	 * browser -- is what the relay reports to other participants.
	 */
	public function testSessionSignsTheUsersDisplayNameAndAvatarIntoTheToken(): void {
		$user = $this->createStub(IUser::class);
		$user->method('getUID')->willReturn('alice');
		$user->method('getDisplayName')->willReturn('Alice Anderson');

		$userSession = $this->createStub(IUserSession::class);
		$userSession->method('getUser')->willReturn($user);

		$file = $this->createStub(File::class);
		$file->method('getMimeType')->willReturn('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
		$file->method('getEtag')->willReturn('"etag-1"');
		$file->method('isUpdateable')->willReturn(true);

		$fileAccess = $this->createStub(FileAccessService::class);
		$fileAccess->method('getReadableFile')->willReturn($file);

		$session = new Session();
		$session->setId(7);
		$session->setRoomId('room-1');

		$urlGenerator = $this->createMock(IURLGenerator::class);
		$urlGenerator->expects(self::once())
			->method('linkToRouteAbsolute')
			->with('core.Avatar.getAvatar', ['userId' => 'alice', 'size' => 64])
			->willReturn('https://cloud.example.test/index.php/avatar/alice/64');

		$rooms = $this->createMock(RoomService::class);
		$rooms->expects(self::once())
			->method('resolveSession')
			->with(1, 'docx', '"etag-1"')
			->willReturn($session);
		$rooms->expects(self::once())
			->method('issueToken')
			->with(
				$session,
				'alice',
				'write',
				'Alice Anderson',
				'https://cloud.example.test/index.php/avatar/alice/64',
			)
			->willReturn('signed-token');

		$controller = new CollaborationController(
			'touchflows_betteroffice',
			$this->createStub(IRequest::class),
			$userSession,
			$fileAccess,
			$rooms,
			$this->createStub(ConflictService::class),
			$urlGenerator,
		);

		$response = $controller->session(1);

		self::assertSame(Http::STATUS_OK, $response->getStatus());
		self::assertSame('signed-token', $response->getData()['token']);
		self::assertSame('room-1', $response->getData()['roomId']);
		self::assertSame('write', $response->getData()['role']);
	}

	/**
	 * The room id hashes the format (`RoomService::computeRoomId`), so the
	 * format has to come from the file's own mime type: a spreadsheet
	 * resolved as "docx" would land in the word processor's room, where every
	 * peer would be running a different CRDT.
	 */
	public function testSessionTakesTheRoomFormatFromTheFilesMimeType(): void {
		$user = $this->createStub(IUser::class);
		$user->method('getUID')->willReturn('alice');
		$user->method('getDisplayName')->willReturn('Alice Anderson');

		$userSession = $this->createStub(IUserSession::class);
		$userSession->method('getUser')->willReturn($user);

		$file = $this->createStub(File::class);
		$file->method('getMimeType')->willReturn('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
		$file->method('getEtag')->willReturn('"etag-1"');
		$file->method('isUpdateable')->willReturn(true);

		$fileAccess = $this->createStub(FileAccessService::class);
		$fileAccess->method('getReadableFile')->willReturn($file);

		$session = new Session();
		$session->setId(7);
		$session->setRoomId('room-xlsx');

		$rooms = $this->createMock(RoomService::class);
		$rooms->expects(self::once())
			->method('resolveSession')
			->with(1, 'xlsx', '"etag-1"')
			->willReturn($session);
		$rooms->method('issueToken')->willReturn('signed-token');

		$controller = new CollaborationController(
			'touchflows_betteroffice',
			$this->createStub(IRequest::class),
			$userSession,
			$fileAccess,
			$rooms,
			$this->createStub(ConflictService::class),
			$this->createStub(IURLGenerator::class),
		);

		self::assertSame('room-xlsx', $controller->session(1)->getData()['roomId']);
	}

	public function testSessionRefusesAnUnauthenticatedCallerBeforeTouchingTheFile(): void {
		$userSession = $this->createStub(IUserSession::class);
		$userSession->method('getUser')->willReturn(null);

		$rooms = $this->createMock(RoomService::class);
		$rooms->expects(self::never())->method('issueToken');

		$controller = new CollaborationController(
			'touchflows_betteroffice',
			$this->createStub(IRequest::class),
			$userSession,
			$this->createStub(FileAccessService::class),
			$rooms,
			$this->createStub(ConflictService::class),
			$this->createStub(IURLGenerator::class),
		);

		$response = $controller->session(1);

		self::assertSame(Http::STATUS_UNAUTHORIZED, $response->getStatus());
	}

	/**
	 * The seed is built on the relay from the file's own bytes, so a client
	 * cannot supply a seed the file does not match.
	 */
	public function testSeedBuildsTheRoomsSeedOnTheRelayFromTheFileBytes(): void {
		$user = $this->createStub(IUser::class);
		$user->method('getUID')->willReturn('alice');
		$userSession = $this->createStub(IUserSession::class);
		$userSession->method('getUser')->willReturn($user);

		$documents = $this->createMock(DocumentService::class);
		$documents->method('read')->with('alice', 1)->willReturn(
			new Document('file bytes', '"etag-1"', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx'),
		);

		$session = new Session();
		$session->setId(7);
		$session->setRoomId('room-1');

		$rooms = $this->createMock(RoomService::class);
		$rooms->expects(self::once())->method('resolveSession')->with(1, 'docx', '"etag-1"')->willReturn($session);
		$rooms->expects(self::once())->method('resolveSeed')->with($session, 'built-seed')->willReturn('built-seed');

		$relaySeeds = $this->createMock(RelaySeedService::class);
		$relaySeeds->expects(self::once())->method('build')->with('room-1', 'file bytes')->willReturn('built-seed');

		$controller = new CollaborationController(
			'touchflows_betteroffice',
			$this->createStub(IRequest::class),
			$userSession,
			$this->createStub(FileAccessService::class),
			$rooms,
			$this->createStub(ConflictService::class),
			$this->createStub(IURLGenerator::class),
		);

		$response = $controller->seed(1, $documents, $relaySeeds);

		self::assertSame(Http::STATUS_OK, $response->getStatus());
		self::assertSame(base64_encode('built-seed'), $response->getData()['seed']);
	}

	/** A room that already has its seed opens that seed; the relay is not asked to build another. */
	public function testSeedReturnsTheExistingSeedWithoutAskingTheRelay(): void {
		$user = $this->createStub(IUser::class);
		$user->method('getUID')->willReturn('alice');
		$userSession = $this->createStub(IUserSession::class);
		$userSession->method('getUser')->willReturn($user);

		$documents = $this->createStub(DocumentService::class);
		$documents->method('read')->willReturn(
			new Document('file bytes', '"etag-1"', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx'),
		);

		$session = new Session();
		$session->setId(7);
		$session->setRoomId('room-1');
		$session->setSeed('existing-seed');

		$rooms = $this->createMock(RoomService::class);
		$rooms->method('resolveSession')->willReturn($session);
		$rooms->expects(self::never())->method('resolveSeed');

		$relaySeeds = $this->createMock(RelaySeedService::class);
		$relaySeeds->expects(self::never())->method('build');

		$controller = new CollaborationController(
			'touchflows_betteroffice',
			$this->createStub(IRequest::class),
			$userSession,
			$this->createStub(FileAccessService::class),
			$rooms,
			$this->createStub(ConflictService::class),
			$this->createStub(IURLGenerator::class),
		);

		self::assertSame(base64_encode('existing-seed'), $controller->seed(1, $documents, $relaySeeds)->getData()['seed']);
	}

	/** When the relay cannot build the seed the editor is told so, not handed an empty seed. */
	public function testSeedReportsBadGatewayWhenTheRelayCannotBuildIt(): void {
		$user = $this->createStub(IUser::class);
		$user->method('getUID')->willReturn('alice');
		$userSession = $this->createStub(IUserSession::class);
		$userSession->method('getUser')->willReturn($user);

		$documents = $this->createStub(DocumentService::class);
		$documents->method('read')->willReturn(
			new Document('file bytes', '"etag-1"', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'a.docx'),
		);

		$session = new Session();
		$session->setId(7);
		$session->setRoomId('room-1');

		$rooms = $this->createMock(RoomService::class);
		$rooms->method('resolveSession')->willReturn($session);
		$rooms->expects(self::never())->method('resolveSeed');

		$relaySeeds = $this->createStub(RelaySeedService::class);
		$relaySeeds->method('build')->willThrowException(new RelaySeedException('down'));

		$controller = new CollaborationController(
			'touchflows_betteroffice',
			$this->createStub(IRequest::class),
			$userSession,
			$this->createStub(FileAccessService::class),
			$rooms,
			$this->createStub(ConflictService::class),
			$this->createStub(IURLGenerator::class),
		);

		self::assertSame(Http::STATUS_BAD_GATEWAY, $controller->seed(1, $documents, $relaySeeds)->getStatus());
	}
}
