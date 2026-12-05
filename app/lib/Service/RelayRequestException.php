<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

/**
 * A verified relay request that the app still refuses: the token is for a
 * different file or room, the wrong purpose, or the lease is no longer the
 * newest the app has accepted (PLAN.md §9.2).
 */
class RelayRequestException extends \RuntimeException {
	public function __construct(
		public readonly string $reason,
	) {
		parent::__construct("Relay request refused: {$reason}");
	}
}
