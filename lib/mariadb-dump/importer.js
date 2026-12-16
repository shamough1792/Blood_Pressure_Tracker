const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { createSqlitePool } = require('../db/sqlite-pool');
const { runSqliteMigrations } = require('../migrations-sqlite');
const { parseMariaDbDump, TABLE_COLUMNS } = require('./parser');

const MAX_DUMP_BYTES = 64 * 1024 * 1024;

async function readDumpFile(filename) {
    const stat = await fs.stat(filename);
    if (!stat.isFile() || stat.size > MAX_DUMP_BYTES) throw new Error('SQL 備份超過 64 MB 限制或不是一般檔案');
    const input = await fs.readFile(filename);
    const buffer = filename.toLowerCase().endsWith('.gz') ? zlib.gunzipSync(input, { maxOutputLength: MAX_DUMP_BYTES }) : input;
    if (buffer.length > MAX_DUMP_BYTES) throw new Error('解壓後的 SQL 備份超過 64 MB 限制');
    return buffer.toString('utf8');
}

function rowFingerprint(rows, columns, keyColumn) {
    const hash = crypto.createHash('sha256');
    const orderedRows = [...rows].sort((left, right) => {
        const a = left[keyColumn], b = right[keyColumn];
        return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
    });
    for (const row of orderedRows) hash.update(JSON.stringify(columns.map(column => row[column])) + '\n');
    return hash.digest('hex');
}

function summarizeTable(name, rows) {
    const primary = name === 'schema_migrations' ? null : 'id';
    const ids = primary ? rows.map(row => Number(row[primary])).filter(Number.isFinite) : [];
    const timeColumn = ({ users: 'created_at', records: 'recorded_at', admin_audit_logs: 'created_at', backup_logs: 'created_at', database_backup_reports: 'completed_at', schema_migrations: 'applied_at' })[name];
    const times = rows.map(row => row[timeColumn]).filter(value => typeof value === 'string').sort();
    return { rows: rows.length, minId: ids.length ? Math.min(...ids) : null, maxId: ids.length ? Math.max(...ids) : null, minTime: times[0] || null, maxTime: times.at(-1) || null };
}

function buildReport(tables) {
    return Object.fromEntries(Object.entries(tables).map(([name, table]) => [name, summarizeTable(name, table.rows)]));
}

async function previewMariaDbDumpFile(sourcePath) {
    const source = path.resolve(sourcePath);
    const parsed = parseMariaDbDump(await readDumpFile(source));
    return { source: path.basename(source), tables: buildReport(parsed.tables), foreignKeyViolations: null };
}

async function importMariaDbDumpFile(sourcePath, targetPath) {
    const source = path.resolve(sourcePath);
    const target = path.resolve(targetPath);
    const directory = path.dirname(target);
    await fs.mkdir(directory, { recursive: true });
    try { await fs.access(target); throw new Error('目標 SQLite 檔已存在，不會覆蓋'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }

    const parsed = parseMariaDbDump(await readDumpFile(source));
    const sourceReport = buildReport(parsed.tables);
    const temporary = path.join(directory, `.${path.basename(target)}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`);
    const db = createSqlitePool(temporary);
    let linked = false;
    try {
        await runSqliteMigrations(db, { logger: { info() {} } });
        await db.transaction(async connection => {
            for (const [table, columns] of Object.entries(TABLE_COLUMNS)) {
                const rows = parsed.tables[table].rows;
                if (!rows.length) continue;
                const sql = `INSERT INTO \`${table}\` (${columns.map(column => `\`${column}\``).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
                for (const row of rows) await connection.query(sql, columns.map(column => row[column]));
            }
        });
        const [violations] = await db.promise().query('PRAGMA foreign_key_check');
        if (violations.length) throw new Error(`SQLite 外鍵檢查失敗，共 ${violations.length} 筆`);
        const targetTables = Object.create(null);
        for (const [table, columns] of Object.entries(TABLE_COLUMNS)) {
            const quoted = columns.map(column => `\`${column}\``).join(', ');
            const [rows] = await db.promise().query(`SELECT ${quoted} FROM \`${table}\` ORDER BY ${table === 'schema_migrations' ? '`name`' : '`id`'}`);
            const sourceRows = parsed.tables[table].rows;
            const keyColumn = table === 'schema_migrations' ? 'name' : 'id';
            if (rows.length !== sourceRows.length || rowFingerprint(rows, columns, keyColumn) !== rowFingerprint(sourceRows, columns, keyColumn)) throw new Error('資料核對不符：' + table);
            targetTables[table] = { rows };
        }
        const targetReport = buildReport(targetTables);
        const summaryMismatches = Object.keys(sourceReport).flatMap(table =>
            Object.keys(sourceReport[table]).filter(key => sourceReport[table][key] !== targetReport[table][key]).map(key => table + '.' + key)
        );
        if (summaryMismatches.length) throw new Error('匯入前後摘要核對不符：' + summaryMismatches.join(', '));
        await db.promise().end();
        await fs.link(temporary, target);
        linked = true;
        await fs.unlink(temporary);
        return { source: path.basename(source), target, tables: sourceReport, foreignKeyViolations: 0 };
    } catch (error) {
        if (linked) await fs.unlink(target).catch(() => {});
        throw error;
    } finally {
        try { await db.promise().end(); } catch {}
        await fs.unlink(temporary).catch(() => {});
    }
}

module.exports = { readDumpFile, previewMariaDbDumpFile, importMariaDbDumpFile, buildReport, MAX_DUMP_BYTES };
