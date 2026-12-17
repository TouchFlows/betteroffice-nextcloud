<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

use OCP\Http\Client\IClientService;

/**
 * Asks the relay to build a room's initial collaborative state from the
 * file's bytes. The relay runs the same engine as its saves, so the seed and
 * the saved file come from one place, and no browser supplies the seed.
 */
class RelaySeedService {
	private const TIMEOUT_SECONDS = 60;

	public function __construct(
		private IClientService $clients,
		private RelayConfigService $relayConfig,
		private SharedSecretService $secret,
	) {
	}

	/** @throws RelaySeedException */
	public function build(string $roomId, string $source): string {
		$url = rtrim($this->relayConfig->getRelayUrl(), '/') . '/seed/' . rawurlencode($roomId);
		$signature = hash_hmac('sha256', $roomId . "\n" . hash('sha256', $source), $this->secret->getSecret());

		try {
			$response = $this->clients->newClient()->post($url, [
				'body' => $source,
				'headers' => ['X-BetterOffice-Seed-Signature' => $signature],
				'timeout' => self::TIMEOUT_SECONDS,
			]);
			$body = $response->getBody();
		} catch (\Throwable $error) {
			throw new RelaySeedException("The relay could not build the seed for room {$roomId}", previous: $error);
		}

		if (!is_string($body) || $body === '') {
			throw new RelaySeedException("The relay returned an empty seed for room {$roomId}");
		}

		return $body;
	}
}
