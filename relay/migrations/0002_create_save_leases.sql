-- Save-lease state per room (PLAN.md §9.2): the one designated writer, its
-- time-limited lease, and the fencing token that orders leases. `fence` rises
-- on every grant, so a previous leader's save can be refused by number alone.
-- `saved_fence` is the newest fence whose save reached the file; it never
-- moves backwards, so a late save from an older leader cannot overwrite it.
--
-- Rollback: `0002_create_save_leases.down.sql` drops only this table. Lease
-- rows hold no document content, so dropping them loses no edits; the next
-- leader simply starts from fence 1 again.
CREATE TABLE room_save_leases (
	room_id VARCHAR(64) NOT NULL,
	fence BIGINT UNSIGNED NOT NULL DEFAULT 0,
	holder VARCHAR(128) NULL,
	expires_at DATETIME(3) NULL,
	saved_fence BIGINT UNSIGNED NOT NULL DEFAULT 0,
	PRIMARY KEY (room_id),
	CONSTRAINT room_save_leases_room_id_fk FOREIGN KEY (room_id) REFERENCES rooms (room_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
