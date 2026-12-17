<?php

declare(strict_types=1);

return [
	'routes' => [
		['name' => 'page#index', 'url' => '/', 'verb' => 'GET'],
		['name' => 'editor#open', 'url' => '/editor/{fileId}', 'verb' => 'GET', 'requirements' => ['fileId' => '\d+']],
		['name' => 'document#read', 'url' => '/document/{fileId}', 'verb' => 'GET', 'requirements' => ['fileId' => '\d+']],
		['name' => 'document#save', 'url' => '/document/{fileId}', 'verb' => 'PUT', 'requirements' => ['fileId' => '\d+']],
		['name' => 'relayDocument#source', 'url' => '/relay/document/{fileId}', 'verb' => 'GET', 'requirements' => ['fileId' => '\d+']],
		['name' => 'relayDocument#save', 'url' => '/relay/document/{fileId}', 'verb' => 'PUT', 'requirements' => ['fileId' => '\d+']],
		['name' => 'relayDocument#clearSeed', 'url' => '/relay/seed/{fileId}', 'verb' => 'DELETE', 'requirements' => ['fileId' => '\d+']],
		['name' => 'collaboration#session', 'url' => '/collab/session/{fileId}', 'verb' => 'POST', 'requirements' => ['fileId' => '\d+']],
		['name' => 'collaboration#seed', 'url' => '/collab/session/{fileId}/seed', 'verb' => 'POST', 'requirements' => ['fileId' => '\d+']],
		['name' => 'conflict#resolve', 'url' => '/conflicts/{conflictId}/resolve', 'verb' => 'POST', 'requirements' => ['conflictId' => '\d+']],
		['name' => 'settings#saveRelayUrl', 'url' => '/settings/relay-url', 'verb' => 'POST'],
		['name' => 'settings#regenerateSecret', 'url' => '/settings/secret', 'verb' => 'POST'],
	],
];
