<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Schema\ColumnType;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/**
 * `betteroffice_conflicts` (PLAN.md §9.5, §10): one row per external
 * modification that a room's save refused. The copy it points at holds the
 * collaborative state that would otherwise have been lost, so a user can
 * recover it instead of losing edits.
 *
 * The unique constraint on (session_id, external_etag) makes recording one
 * conflict idempotent: relay retries of the same refused save, or two saves
 * racing on the same external change, produce one row and one copy.
 *
 * Forward-only, per migrations/README.md.
 */
class Version000300Date20261207120000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		$schema = $schemaClosure();
		if ($schema->hasTable('betteroffice_conflicts')) {
			return null;
		}

		$table = $schema->createTable('betteroffice_conflicts');
		$table->addColumn('id', ColumnType::Bigint, ['autoincrement' => true, 'notnull' => true]);
		$table->addColumn('session_id', ColumnType::Bigint, ['notnull' => true]);
		$table->addColumn('original_etag', ColumnType::String, ['notnull' => true, 'length' => 128]);
		$table->addColumn('external_etag', ColumnType::String, ['notnull' => true, 'length' => 128]);
		$table->addColumn('conflict_file_id', ColumnType::Bigint, ['notnull' => true]);
		$table->addColumn('status', ColumnType::String, ['notnull' => true, 'length' => 16, 'default' => 'open']);
		$table->addColumn('created_at', ColumnType::DatetimeImmutable, ['notnull' => true]);

		$table->setPrimaryKey(['id']);
		$table->addUniqueConstraint(['session_id', 'external_etag'], 'bo_conflicts_session_etag');

		return $schema;
	}
}
