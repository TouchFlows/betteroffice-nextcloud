<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

/** The conflict was already decided; a second decision would silently change the original. */
class ConflictAlreadyResolvedException extends \RuntimeException {
}
