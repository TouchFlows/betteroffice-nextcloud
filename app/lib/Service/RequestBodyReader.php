<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Service;

/**
 * Reads a save body with a hard ceiling. A chunked body has no Content-Length to check, so the
 * stream is read at most one byte past the limit: anything longer is refused before it is held
 * in memory, not after.
 */
class RequestBodyReader {
	/**
	 * @param resource $stream
	 * @return string|false the body, or false when the stream cannot be read
	 * @throws FileTooLargeException when the body is longer than $maxBytes
	 */
	public static function readUpTo($stream, int $maxBytes): string|false {
		$content = stream_get_contents($stream, $maxBytes + 1);
		if ($content !== false && strlen($content) > $maxBytes) {
			throw new FileTooLargeException("Request body exceeds the {$maxBytes} byte limit");
		}

		return $content;
	}
}
