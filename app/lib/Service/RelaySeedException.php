<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

/** The relay could not build a room's seed: it was unreachable, refused the signature, or could not read the file. */
class RelaySeedException extends \RuntimeException {
}
