<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Tests\Unit\Service;

use OCA\BetterOffice\Service\RelayTokenException;
use OCA\BetterOffice\Service\RelayTokenService;
use PHPUnit\Framework\TestCase;

/** Signs claims the way relay/src/leaseToken.ts does, so these tests pin the cross-language format. */
class RelayTokenServiceTest extends TestCase {
	private const SECRET = 'shared-secret';

	private RelayTokenService $service;

	protected function setUp(): void {
		$this->service = new RelayTokenService();
	}

	/** @param array<string, mixed> $claims */
	private function sign(array $claims, string $secret = self::SECRET): string {
		$encode = static fn (string $bytes): string => rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
		$header = $encode(json_encode(['alg' => 'HS256', 'typ' => 'JWT']));
		$payload = $encode(json_encode($claims));
		$signature = hash_hmac('sha256', "{$header}.{$payload}", $secret, true);

		return "{$header}.{$payload}." . $encode($signature);
	}

	public function testAValidlySignedUnexpiredTokenVerifiesAndReturnsItsClaims(): void {
		$claims = ['roomId' => 'room-1', 'holder' => 'relay-worker', 'fence' => 3, 'exp' => 2_000_000_000];

		self::assertSame($claims, $this->service->verify($this->sign($claims), self::SECRET, 1_000));
	}

	public function testATokenSignedWithAnotherSecretIsRejectedAsABadSignature(): void {
		$token = $this->sign(['exp' => 2_000_000_000], 'other-secret');

		$this->expectException(RelayTokenException::class);
		$this->expectExceptionMessage('bad-signature');
		$this->service->verify($token, self::SECRET, 1_000);
	}

	public function testAnExpiredTokenIsRejectedEvenWithAValidSignature(): void {
		try {
			$this->service->verify($this->sign(['exp' => 500]), self::SECRET, 1_000);
			self::fail('an expired token must not verify');
		} catch (RelayTokenException $error) {
			self::assertSame('expired', $error->reason);
		}
	}

	public function testATokenWithTheWrongNumberOfSegmentsIsMalformed(): void {
		try {
			$this->service->verify('not.a-token', self::SECRET, 1_000);
			self::fail('a two-segment token must not verify');
		} catch (RelayTokenException $error) {
			self::assertSame('malformed', $error->reason);
		}
	}

	public function testATokenWithoutAnExpirationIsMalformed(): void {
		try {
			$this->service->verify($this->sign(['roomId' => 'room-1']), self::SECRET, 1_000);
			self::fail('a token without exp must not verify');
		} catch (RelayTokenException $error) {
			self::assertSame('malformed', $error->reason);
		}
	}
}
