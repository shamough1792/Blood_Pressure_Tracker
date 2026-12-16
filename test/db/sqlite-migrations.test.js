const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSqlitePool } = require('../../lib/db/sqlite-pool');
const { runSqliteMigrations } = require('../../lib/migrations-sqlite');

test('SQLite migrations create the complete schema and keep source history separate', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-sqlite-migration-'));
    const pool = createSqlitePool(path.join(directory, 'tracker.sqlite'));
    const logs = { info() {} };
    try {
        const first = await runSqliteMigrations(pool, { logger: logs });
        assert.deepEqual(first, ['migration-001-initial-schema.sql']);
        const [tables] = await pool.promise().query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
        assert.deepEqual(tables.map(row => row.name), ['admin_audit_logs', 'app_schema_migrations', 'backup_logs', 'database_backup_reports', 'records', 'schema_migrations', 'sqlite_sequence', 'users']);
        await pool.promise().query("INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)", ['migration-001-add-users.sql', 'legacy-checksum']);
        assert.deepEqual(await runSqliteMigrations(pool, { logger: logs }), []);
        const [sourceHistory] = await pool.promise().query('SELECT name, checksum FROM schema_migrations');
        assert.deepEqual(sourceHistory, [{ name: 'migration-001-add-users.sql', checksum: 'legacy-checksum' }]);
    } finally {
        await pool.promise().end();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});


