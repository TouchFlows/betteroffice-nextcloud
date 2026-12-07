<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Db;

use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Db\QBMapper;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;

/** @template-extends QBMapper<Conflict> */
class ConflictMapper extends QBMapper {
	public function __construct(IDBConnection $db) {
		parent::__construct($db, 'betteroffice_conflicts', Conflict::class);
	}

	/** @throws DoesNotExistException */
	public function findById(int $id): Conflict {
		$query = $this->db->getQueryBuilder();
		$query->select('*')
			->from($this->getTableName())
			->where($query->expr()->eq('id', $query->createNamedParameter($id, IQueryBuilder::PARAM_INT)));

		return $this->findEntity($query);
	}

	/** @throws DoesNotExistException */
	public function findOpenBySessionId(int $sessionId): Conflict {
		$query = $this->db->getQueryBuilder();
		$query->select('*')
			->from($this->getTableName())
			->where($query->expr()->eq('session_id', $query->createNamedParameter($sessionId, IQueryBuilder::PARAM_INT)))
			->andWhere($query->expr()->eq('status', $query->createNamedParameter('open')))
			->orderBy('id', 'DESC')
			->setMaxResults(1);

		return $this->findEntity($query);
	}

	/** @throws DoesNotExistException */
	public function findBySessionAndExternalEtag(int $sessionId, string $externalEtag): Conflict {
		$query = $this->db->getQueryBuilder();
		$query->select('*')
			->from($this->getTableName())
			->where($query->expr()->eq('session_id', $query->createNamedParameter($sessionId, IQueryBuilder::PARAM_INT)))
			->andWhere($query->expr()->eq('external_etag', $query->createNamedParameter($externalEtag)));

		return $this->findEntity($query);
	}
}
