-- The file a room's collaborative state was built from (PLAN.md §9.3). An xlsx
-- engine refuses a state whose base differs from the bytes it opens, so every
-- save serializes against this copy, not the file as the last save left it.
-- It is kept durably so a restarted relay can still save a room that has
-- been written to since it was built. One row per room, removed with it.
CREATE TABLE room_bases (
	room_id VARCHAR(64) NOT NULL,
	base_bytes LONGBLOB NOT NULL,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (room_id),
	CONSTRAINT room_bases_room_id_fk FOREIGN KEY (room_id) REFERENCES rooms (room_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
