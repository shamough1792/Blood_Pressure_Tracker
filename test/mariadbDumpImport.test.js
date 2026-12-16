const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { TABLE_COLUMNS } = require('../lib/mariadb-dump/parser');
const { previewMariaDbDumpFile, importMariaDbDumpFile } = require('../lib/mariadb-dump/importer');

const rows = {
    users: [
        [2, 'SecondUserMarker', '#654321', '2026-03-30 09:07:00'],
        [1, 'PrivateMeasurementMarker', '#123456', '2026-03-30 09:05:00']
    ],
    records: [[7, 128, 82, 68, '2026-03-30 09:06:00', 1]],
    admin_audit_logs: [], backup_logs: [], database_backup_reports: [],
    schema_migrations: [['001_initial', 'abc123', '2026-03-30 09:00:00']]
};

function sqlValue(value) {
    if (value === null) return 'NULL';
    if (typeof value === 'number') return String(value);
    return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function makeDump(data = rows) {
    return Object.entries(TABLE_COLUMNS).map(([table, columns]) => {
        const schema = `CREATE TABLE \`${table}\` (${columns.map(column => `\`${column}\` text`).join(', ')});`;
        const inserts = data[table].length
            ? `INSERT INTO \`${table}\` VALUES ${data[table].map(row => `(${row.map(sqlValue).join(',')})`).join(',')};`
            : '';
        return `${schema}\n${inserts}`;
    }).join('\n');
}

async function withTempDir(run) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-import-'));
    try { await run(directory); } finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('imports SQL.GZ while preserving rows and reporting metadata only', async () => {
    await withTempDir(async directory => {
        const source = path.join(directory, 'backup.sql.gz');
        const target = path.join(directory, 'tracker.sqlite');
        await fs.writeFile(source, zlib.gzipSync(makeDump()));
        const report = await importMariaDbDumpFile(source, target);
        assert.equal(report.foreignKeyViolations, 0);
        assert.deepEqual(Object.fromEntries(Object.entries(report.tables).map(([name, value]) => [name, value.rows])), {
            users: 2, records: 1, admin_audit_logs: 0, backup_logs: 0,
            database_backup_reports: 0, schema_migrations: 1
        });
        assert.equal(JSON.stringify(report).includes('PrivateMeasurementMarker'), false);
        assert.ok((await fs.stat(target)).size > 0);
    });
});

test('preview reads table counts without creating a database', async () => {
    await withTempDir(async directory => {
        const source = path.join(directory, 'backup.sql');
        await fs.writeFile(source, makeDump());
        const report = await previewMariaDbDumpFile(source);
        assert.equal(report.tables.records.rows, 1);
        assert.equal(report.tables.users.rows, 2);
        assert.equal((await fs.readdir(directory)).length, 1);
    });
});

test('refuses to overwrite an existing target', async () => {
    await withTempDir(async directory => {
        const source = path.join(directory, 'backup.sql');
        const target = path.join(directory, 'existing.sqlite');
        const original = Buffer.from('existing database');
        await fs.writeFile(source, makeDump());
        await fs.writeFile(target, original);
        await assert.rejects(importMariaDbDumpFile(source, target), /不會覆蓋/);
        assert.deepEqual(await fs.readFile(target), original);
    });
});

test('rejects orphan records and removes the temporary database', async () => {
    await withTempDir(async directory => {
        const source = path.join(directory, 'orphan.sql');
        const target = path.join(directory, 'tracker.sqlite');
        const invalid = { ...rows, records: [[7, 128, 82, 68, '2026-03-30 09:06:00', 999]] };
        await fs.writeFile(source, makeDump(invalid));
        await assert.rejects(importMariaDbDumpFile(source, target));
        assert.equal(await fs.stat(target).then(() => true, () => false), false);
        assert.deepEqual((await fs.readdir(directory)).sort(), ['orphan.sql']);
    });
});
