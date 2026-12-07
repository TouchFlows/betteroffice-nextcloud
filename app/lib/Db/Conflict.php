<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Db;

use OCP\AppFramework\Db\Entity;
use OCP\DB\Schema\ColumnType;
use OCP\DB\Types;

/**
 * A `betteroffice_conflicts` row (PLAN.md §10). `conflictFileId` is the
 * Nextcloud file holding the collaborative state a refused save would have
 * overwritten.
 *
 * @method int getSessionId()
 * @method void setSessionId(int $sessionId)
 * @method string getOriginalEtag()
 * @method void setOriginalEtag(string $originalEtag)
 * @method string getExternalEtag()
 * @method void setExternalEtag(string $externalEtag)
 * @method int getConflictFileId()
 * @method void setConflictFileId(int $conflictFileId)
 * @method string getStatus()
 * @method void setStatus(string $status)
 * @method \DateTimeImmutable getCreatedAt()
 * @method void setCreatedAt(\DateTimeImmutable $createdAt)
 */
class Conflict extends Entity {
	protected $sessionId;
	protected $originalEtag;
	protected $externalEtag;
	protected $conflictFileId;
	protected $status;
	protected $createdAt;

	public function __construct() {
		$this->addType('sessionId', ColumnType::Bigint);
		$this->addType('originalEtag', Types::STRING);
		$this->addType('externalEtag', Types::STRING);
		$this->addType('conflictFileId', ColumnType::Bigint);
		$this->addType('status', Types::STRING);
		$this->addType('createdAt', Types::DATETIME_IMMUTABLE);
	}
}
