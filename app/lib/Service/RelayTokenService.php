<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

/**
 * Verifies the compact HS256 tokens the relay signs with the secret it shares
 * with this app (PLAN.md §9.2-9.3): the relay's own request credentials and
 * the save lease it presents with a write. It is the PHP side of
 * relay/src/leaseToken.ts and must accept exactly what that signs.
 */
class RelayTokenService {
	/**
	 * @return array<string, mixed> the verified claims
	 * @throws RelayTokenException
	 */
	public function verify(string $token, string $secret, int $nowSeconds): array {
		$parts = explode('.', $token);
		if (count($parts) !== 3) {
			throw new RelayTokenException('malformed');
		}
		[$headerPart, $payloadPart, $signaturePart] = $parts;

		$expected = hash_hmac('sha256', "{$headerPart}.{$payloadPart}", $secret, true);
		$actual = $this->base64UrlDecode($signaturePart);
		if ($actual === null || !hash_equals($expected, $actual)) {
			throw new RelayTokenException('bad-signature');
		}

		$payload = $this->base64UrlDecode($payloadPart);
		$claims = $payload === null ? null : json_decode($payload, true);
		if (!is_array($claims)) {
			throw new RelayTokenException('malformed');
		}
		if (!isset($claims['exp']) || !is_int($claims['exp'])) {
			throw new RelayTokenException('malformed');
		}
		if ($claims['exp'] <= $nowSeconds) {
			throw new RelayTokenException('expired');
		}

		return $claims;
	}

	private function base64UrlDecode(string $segment): ?string {
		$padded = strtr($segment, '-_', '+/');
		$padded .= str_repeat('=', (4 - strlen($padded) % 4) % 4);

		return base64_decode($padded, true) ?: null;
	}
}
