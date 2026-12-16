CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK(length(name) <= 50),
    color TEXT NOT NULL DEFAULT '#4CAF50',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    high_pressure INTEGER NOT NULL,
    low_pressure INTEGER NOT NULL,
    heartbeat INTEGER NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_records_user_recorded_at ON records(user_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_records_recorded_at ON records(recorded_at);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id INTEGER DEFAULT NULL,
    affected_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_logs(created_at, id);
CREATE INDEX IF NOT EXISTS idx_audit_target ON admin_audit_logs(target_id, action, id);

CREATE TABLE IF NOT EXISTS backup_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL,
    format TEXT NOT NULL,
    record_count INTEGER NOT NULL,
    user_count INTEGER NOT NULL,
    checksum TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS database_backup_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL,
    source TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    status TEXT NOT NULL,
    reference TEXT NOT NULL,
    checksum TEXT DEFAULT NULL,
    note TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_db_backup_completed ON database_backup_reports(completed_at, id);

-- 舊 MariaDB 升級歷史由 importer 原樣保留；SQLite 的升級狀態使用 app_schema_migrations。
CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

