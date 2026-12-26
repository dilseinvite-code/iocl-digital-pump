-- Immutable record backups and append-only restore events. No existing rows changed.
CREATE TABLE admin_operation_archives (
 id TEXT PRIMARY KEY,
 outlet_id TEXT NOT NULL REFERENCES retail_outlets(id),
 shift_id TEXT REFERENCES operational_shifts(id),
 business_date TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('FINANCE','COLLECTION','NOZZLE','DIP','RECEIPT','LEGACY_CNG')),
 record_id TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('ARCHIVE','REOPEN')),
 before_json TEXT NOT NULL CHECK(json_valid(before_json)),
 source_json TEXT CHECK(source_json IS NULL OR json_valid(source_json)),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 5 AND 500),
 actor_id TEXT NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL
);
CREATE INDEX admin_operation_archives_scope ON admin_operation_archives(outlet_id,business_date,created_at);
CREATE TABLE admin_operation_restores (
 archive_id TEXT PRIMARY KEY REFERENCES admin_operation_archives(id),
 actor_id TEXT NOT NULL REFERENCES users(id),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 5 AND 500),
 created_at TEXT NOT NULL
);
CREATE TRIGGER admin_operation_archive_no_update BEFORE UPDATE ON admin_operation_archives BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ARCHIVE'); END;
CREATE TRIGGER admin_operation_archive_no_delete BEFORE DELETE ON admin_operation_archives BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ARCHIVE'); END;
CREATE TRIGGER admin_operation_restore_no_update BEFORE UPDATE ON admin_operation_restores BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ARCHIVE'); END;
CREATE TRIGGER admin_operation_restore_no_delete BEFORE DELETE ON admin_operation_restores BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ARCHIVE'); END;
