<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Tests\Unit\Service;

use OCA\BetterOffice\Service\RelayConfigService;
use OCA\BetterOffice\Service\RelaySeedException;
use OCA\BetterOffice\Service\RelaySeedService;
use OCA\BetterOffice\Service\SharedSecretService;
use OCP\Http\Client\IClient;
use OCP\Http\Client\IClientService;
use OCP\Http\Client\IResponse;
use OCP\IConfig;
use PHPUnit\Framework\Attributes\AllowMockObjectsWithoutExpectations;
use PHPUnit\Framework\TestCase;

class RelaySeedServiceTest extends TestCase {
	private const SECRET = 'shared-secret';

	/** The request goes to the relay's seed route, signed over the room id and the file's digest. */
	public function testBuildPostsTheSignedFileToTheRelaysSeedRoute(): void {
		$source = 'the file bytes';
		$expectedSignature = hash_hmac('sha256', "room-1\n" . hash('sha256', $source), self::SECRET);

		$response = $this->createStub(IResponse::class);
		$response->method('getBody')->willReturn('seed-bytes');

		$client = $this->createMock(IClient::class);
		$client->expects(self::once())
			->method('post')
			->with(
				'https://cloud.example.test/bo-relay/seed/room-1',
				self::callback(fn (array $options): bool => $options['body'] === $source
					&& $options['headers']['X-BetterOffice-Seed-Signature'] === $expectedSignature),
			)
			->willReturn($response);

		$clients = $this->createStub(IClientService::class);
		$clients->method('newClient')->willReturn($client);

		$relayConfig = $this->createStub(RelayConfigService::class);
		$relayConfig->method('getRelayUrl')->willReturn('https://cloud.example.test/bo-relay/');
		$secret = $this->createStub(SharedSecretService::class);
		$secret->method('getSecret')->willReturn(self::SECRET);

		$config = $this->createStub(IConfig::class);
		$config->method('getSystemValueString')->willReturn('');

		$service = new RelaySeedService($clients, $relayConfig, $secret, $config);

		self::assertSame('seed-bytes', $service->build('room-1', $source));
	}

	/** With an internal URL configured, the seed is requested over loopback, not the public relay URL. */
	public function testBuildUsesTheConfiguredInternalUrlWhenSet(): void {
		$response = $this->createStub(IResponse::class);
		$response->method('getBody')->willReturn('seed-bytes');

		$client = $this->createMock(IClient::class);
		$client->expects(self::once())
			->method('post')
			->with('http://127.0.0.1:8787/seed/room-1', self::anything())
			->willReturn($response);

		$clients = $this->createStub(IClientService::class);
		$clients->method('newClient')->willReturn($client);
		$relayConfig = $this->createStub(RelayConfigService::class);
		$relayConfig->method('getRelayUrl')->willReturn('https://cloud.example.test/bo-relay');
		$secret = $this->createStub(SharedSecretService::class);
		$secret->method('getSecret')->willReturn(self::SECRET);
		$config = $this->createStub(IConfig::class);
		$config->method('getSystemValueString')->willReturnMap([['betteroffice_relay_seed_url', '', 'http://127.0.0.1:8787']]);

		self::assertSame('seed-bytes', (new RelaySeedService($clients, $relayConfig, $secret, $config))->build('room-1', 'bytes'));
	}

	/** A transport failure or an error status from the relay surfaces as one exception the controller can map. */
	#[AllowMockObjectsWithoutExpectations]
	public function testBuildWrapsARelayFailureInASeedException(): void {
		$client = $this->createStub(IClient::class);
		$client->method('post')->willThrowException(new \RuntimeException('connection refused'));

		$clients = $this->createStub(IClientService::class);
		$clients->method('newClient')->willReturn($client);
		$relayConfig = $this->createStub(RelayConfigService::class);
		$relayConfig->method('getRelayUrl')->willReturn('https://cloud.example.test/bo-relay');
		$secret = $this->createStub(SharedSecretService::class);
		$secret->method('getSecret')->willReturn(self::SECRET);

		$config = $this->createStub(IConfig::class);
		$config->method('getSystemValueString')->willReturn('');

		$this->expectException(RelaySeedException::class);
		(new RelaySeedService($clients, $relayConfig, $secret, $config))->build('room-1', 'bytes');
	}
}
