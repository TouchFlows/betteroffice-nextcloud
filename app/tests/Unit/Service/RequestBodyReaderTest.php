<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Tests\Unit\Service;

use OCA\BetterOffice\Service\FileTooLargeException;
use OCA\BetterOffice\Service\RequestBodyReader;
use PHPUnit\Framework\TestCase;

class RequestBodyReaderTest extends TestCase {
	/**
	 * A body one byte over the ceiling is refused. The reader must not return it, because a save
	 * that is accepted here is written to the file the user is editing.
	 */
	public function testBodyOverTheLimitIsRefused(): void {
		$stream = $this->streamOf(str_repeat('a', 11));

		$this->expectException(FileTooLargeException::class);
		RequestBodyReader::readUpTo($stream, 10);
	}

	/** A body exactly at the ceiling is the largest allowed save and must still be read in full. */
	public function testBodyAtTheLimitIsReadInFull(): void {
		$body = str_repeat('b', 10);

		self::assertSame($body, RequestBodyReader::readUpTo($this->streamOf($body), 10));
	}

	private function streamOf(string $content) {
		$stream = fopen('php://memory', 'r+b');
		fwrite($stream, $content);
		rewind($stream);

		return $stream;
	}
}
