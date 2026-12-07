<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

/** A relay-signed token that does not verify, with the reason the controller reports. */
class RelayTokenException extends \RuntimeException {
	public function __construct(
		public readonly string $reason,
	) {
		parent::__construct("Relay token rejected: {$reason}");
	}
}
