<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Db;

use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Db\QBMapper;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;

/** @template-extends QBMapper<Session> */
class SessionMapper extends QBMapper {
	public function __construct(IDBConnection $db) {
		parent::__construct($db, 'betteroffice_sessions', Session::class);
	}

	/** @throws DoesNotExistException */
	public function findById(int $id): Session {
		$query = $this->db->getQueryBuilder();
		$query->select('*')
			->from($this->getTableName())
			->where($query->expr()->eq('id', $query->createNamedParameter($id, IQueryBuilder::PARAM_INT)));

		return $this->findEntity($query);
	}

	/** @throws DoesNotExistException */
	public function findByIdentity(string $instanceId, int $fileId, string $format): Session {
		$query = $this->db->getQueryBuilder();
		$query->select('*')
			->from($this->getTableName())
			->where($query->expr()->eq('instance_id', $query->createNamedParameter($instanceId)))
			->andWhere($query->expr()->eq('file_id', $query->createNamedParameter($fileId, IQueryBuilder::PARAM_INT)))
			->andWhere($query->expr()->eq('format', $query->createNamedParameter($format)));

		return $this->findEntity($query);
	}

	/**
	 * Atomic create-if-absent for the room seed (§8.2 steps 4-6): sets the
	 * seed only if this session doesn't already have one. Returns whether
	 * *this* call is the one that set it -- false means another caller won
	 * the race first, and the session's current (authoritative) seed
	 * should be read back instead of trusting the bytes this call offered.
	 */
	public function trySetSeed(int $id, string $seed): bool {
		$query = $this->db->getQueryBuilder();
		$query->update($this->getTableName())
			->set('seed', $query->createNamedParameter($seed, IQueryBuilder::PARAM_LOB))
			->where($query->expr()->eq('id', $query->createNamedParameter($id, IQueryBuilder::PARAM_INT)))
			->andWhere($query->expr()->isNull('seed'));

		return $query->executeStatement() > 0;
	}

	/**
	 * Clears the seed so the next opener seeds from the file as it now stands.
	 * Targeted, not a whole-row update: the save fence lives on the same row.
	 */
	public function clearSeed(int $id): void {
		$query = $this->db->getQueryBuilder();
		$query->update($this->getTableName())
			->set('seed', $query->createNamedParameter(null, IQueryBuilder::PARAM_NULL))
			->where($query->expr()->eq('id', $query->createNamedParameter($id, IQueryBuilder::PARAM_INT)));
		$query->executeStatement();
	}

	/**
	 * Records `fence` as the newest save-lease token accepted for this room,
	 * only if it is not older than the one already recorded (PLAN.md §9.2).
	 * Returns false for a fence older than the recorded one, so a previous
	 * leader's write is refused. The comparison runs in the UPDATE itself, so
	 * two concurrent writers cannot both succeed.
	 */
	public function advanceSaveFence(int $id, int $fence): bool {
		$query = $this->db->getQueryBuilder();
		$query->update($this->getTableName())
			->set('save_fence', $query->createNamedParameter($fence, IQueryBuilder::PARAM_INT))
			->where($query->expr()->eq('id', $query->createNamedParameter($id, IQueryBuilder::PARAM_INT)))
			->andWhere($query->expr()->lte('save_fence', $query->createNamedParameter($fence, IQueryBuilder::PARAM_INT)));

		return $query->executeStatement() > 0;
	}
}
