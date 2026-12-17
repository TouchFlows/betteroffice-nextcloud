<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Controller;

use OCA\BetterOffice\Service\FileAccessDeniedException;
use OCA\BetterOffice\Service\FileAccessService;
use OCA\BetterOffice\Service\FileNotFoundException;
use OCA\BetterOffice\Service\FileTooLargeException;
use OCA\BetterOffice\Service\RelayRequestException;
use OCA\BetterOffice\Service\RelaySaveService;
use OCA\BetterOffice\Service\RelayTokenException;
use OCA\BetterOffice\Service\RelayTokenService;
use OCA\BetterOffice\Service\RequestBodyReader;
use OCA\BetterOffice\Service\SharedSecretService;
use OCA\BetterOffice\Service\StaleEtagException;
use OCA\BetterOffice\Service\UnsupportedFileTypeException;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\IRequest;

/**
 * The relay's two calls into the app (PLAN.md §9.3): read the original, and
 * write the serialized room under a save lease. Neither uses a browser session.
 * Both authenticate with the relay's signed tokens instead, which is why they
 * are public routes with CSRF checks disabled. Every refusal carries a
 * machine-readable `reason` for the relay to map.
 */
class RelayDocumentController extends Controller {
	public function __construct(
		string $appName,
		IRequest $request,
		private SharedSecretService $secret,
		private RelayTokenService $tokens,
		private RelaySaveService $saves,
		private ITimeFactory $time,
	) {
		parent::__construct($appName, $request);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	public function source(int $fileId): DataDisplayResponse|JSONResponse {
		$claims = $this->verifyRequest();
		if ($claims instanceof JSONResponse) {
			return $claims;
		}

		try {
			$document = $this->saves->readSource($fileId, $claims);
		} catch (RelayRequestException $error) {
			return $this->refusal($error);
		} catch (FileNotFoundException) {
			return new JSONResponse(['reason' => 'not-found'], Http::STATUS_NOT_FOUND);
		} catch (FileAccessDeniedException) {
			return new JSONResponse(['reason' => 'forbidden'], Http::STATUS_FORBIDDEN);
		} catch (UnsupportedFileTypeException) {
			return new JSONResponse(['reason' => 'unsupported-file-type'], Http::STATUS_UNSUPPORTED_MEDIA_TYPE);
		} catch (FileTooLargeException) {
			return new JSONResponse(['reason' => 'file-too-large'], Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
		}

		$response = new DataDisplayResponse($document->content, Http::STATUS_OK, [
			'Content-Type' => $document->mimeType,
		]);
		$response->addHeader('Etag', $document->etag);

		return $response;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	public function save(int $fileId): JSONResponse {
		$claims = $this->verifyRequest();
		if ($claims instanceof JSONResponse) {
			return $claims;
		}

		$leaseToken = $this->request->getHeader('X-BetterOffice-Lease');
		try {
			$leaseClaims = $this->tokens->verify($leaseToken, $this->secret->getSecret(), $this->time->getTime());
		} catch (RelayTokenException $error) {
			return new JSONResponse(['reason' => $error->reason], Http::STATUS_UNAUTHORIZED);
		}

		try {
			$content = RequestBodyReader::readUpTo(fopen('php://input', 'rb'), FileAccessService::MAX_FILE_SIZE_BYTES);
		} catch (FileTooLargeException) {
			return new JSONResponse(['reason' => 'file-too-large'], Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
		}
		if ($content === false) {
			return new JSONResponse(['reason' => 'unreadable-body'], Http::STATUS_BAD_REQUEST);
		}

		try {
			$etag = $this->saves->save($fileId, $claims, $leaseClaims, $content);
		} catch (RelayRequestException $error) {
			return $this->refusal($error);
		} catch (StaleEtagException) {
			return new JSONResponse(['reason' => 'stale-etag'], Http::STATUS_CONFLICT);
		} catch (FileNotFoundException) {
			return new JSONResponse(['reason' => 'not-found'], Http::STATUS_NOT_FOUND);
		} catch (FileAccessDeniedException) {
			return new JSONResponse(['reason' => 'forbidden'], Http::STATUS_FORBIDDEN);
		} catch (UnsupportedFileTypeException) {
			return new JSONResponse(['reason' => 'unsupported-file-type'], Http::STATUS_UNSUPPORTED_MEDIA_TYPE);
		} catch (FileTooLargeException) {
			return new JSONResponse(['reason' => 'file-too-large'], Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
		}

		return new JSONResponse(['etag' => $etag]);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	public function clearSeed(int $fileId): JSONResponse {
		$claims = $this->verifyRequest();
		if ($claims instanceof JSONResponse) {
			return $claims;
		}

		$leaseToken = $this->request->getHeader('X-BetterOffice-Lease');
		try {
			$leaseClaims = $this->tokens->verify($leaseToken, $this->secret->getSecret(), $this->time->getTime());
		} catch (RelayTokenException $error) {
			return new JSONResponse(['reason' => $error->reason], Http::STATUS_UNAUTHORIZED);
		}

		try {
			$this->saves->clearSeed($fileId, $claims, $leaseClaims);
		} catch (RelayRequestException $error) {
			return $this->refusal($error);
		} catch (FileNotFoundException) {
			return new JSONResponse(['reason' => 'not-found'], Http::STATUS_NOT_FOUND);
		} catch (FileAccessDeniedException) {
			return new JSONResponse(['reason' => 'forbidden'], Http::STATUS_FORBIDDEN);
		} catch (UnsupportedFileTypeException) {
			return new JSONResponse(['reason' => 'unsupported-file-type'], Http::STATUS_UNSUPPORTED_MEDIA_TYPE);
		}

		return new JSONResponse([]);
	}

	/** @return array<string, mixed>|JSONResponse the verified request claims, or the 401 to return */
	private function verifyRequest(): array|JSONResponse {
		$header = $this->request->getHeader('Authorization');
		if (!str_starts_with($header, 'Bearer ')) {
			return new JSONResponse(['reason' => 'malformed'], Http::STATUS_UNAUTHORIZED);
		}
		try {
			return $this->tokens->verify(substr($header, strlen('Bearer ')), $this->secret->getSecret(), $this->time->getTime());
		} catch (RelayTokenException $error) {
			return new JSONResponse(['reason' => $error->reason], Http::STATUS_UNAUTHORIZED);
		}
	}

	private function refusal(RelayRequestException $error): JSONResponse {
		$status = $error->reason === 'no-session' ? Http::STATUS_NOT_FOUND : Http::STATUS_FORBIDDEN;

		return new JSONResponse(['reason' => $error->reason], $status);
	}
}
