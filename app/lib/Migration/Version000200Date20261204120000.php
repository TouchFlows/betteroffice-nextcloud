<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Schema\ColumnType;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/**
 * Adds `save_fence` to `betteroffice_sessions` (PLAN.md §9.2): the newest
 * save-lease fencing token this app has accepted a write under for the room.
 * The app keeps its own copy rather than trusting the relay's record, so a
 * previous leader's write is refused here even if the relay's view lags.
 *
 * Forward-only, per migrations/README.md: a rollback is a new migration.
 * Existing rows start at 0, meaning no lease-based save has been accepted yet.
 */
class Version000200Date20261204120000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		$schema = $schemaClosure();
		$table = $schema->getTable('betteroffice_sessions');
		$table->addColumn('save_fence', ColumnType::Bigint, ['notnull' => true, 'default' => 0]);

		return $schema;
	}
}
