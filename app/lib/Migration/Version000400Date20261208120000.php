<?php

declare(strict_types=1);

namespace OCA\BetterOffice\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/**
 * Adds `epoch` to `betteroffice_sessions` (PLAN.md §9.5). A conflict decision
 * starts a new epoch for the document: the room id changes and the seed is
 * cleared, so every participant reloads and re-seeds from the decided file
 * instead of carrying collaborative state across the decision. Existing rows
 * start at 0, which keeps their room ids as they were.
 *
 * Forward-only, per migrations/README.md.
 */
class Version000400Date20261208120000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		$schema = $schemaClosure();
		$table = $schema->getTable('betteroffice_sessions');
		$table->addColumn('epoch', Types::BIGINT, ['notnull' => true, 'default' => 0]);

		return $schema;
	}
}
