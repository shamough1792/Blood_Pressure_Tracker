const test = require('node:test');
const assert = require('node:assert/strict');
const { createSqlitePool, prepareSql } = require('../../lib/db/sqlite-pool');
const { withTransaction } = require('../../lib/db-transaction');

test('MySQL SQL constructs used by production routes translate with bound values preserved', () => {
    const input = prepareSql("SELECT DATE_FORMAT(recorded_at, '%Y-%m') AS month, HOUR(recorded_at) AS hour FROM records WHERE recorded_at < DATE_ADD(?, INTERVAL 1 DAY) AND id IN (?) FOR UPDATE", ['2026-03-30 00:00:00', [2, 4]]);
    assert.match(input.sql, /datetime\(\?, '\+1 days'\)/);
    assert.match(input.sql, /id IN \(\?, \?\)$/);
    assert.deepEqual(input.values, ['2026-03-30 00:00:00', 2, 4]);
    const overview = prepareSql('SELECT * FROM records WHERE recorded_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)', []);
    assert.match(overview.sql, /datetime\(NOW\(\), '-7 days'\)/);
});

test('SQLite route helpers preserve date and time semantics', async () => {
    const db = createSqlitePool(':memory:');
    try {
        const [rows] = await db.promise().query("SELECT DATE_FORMAT(?, '%Y-%m') AS month, DATE_FORMAT(?, '%c/%e') AS label, HOUR(?) AS hour, DATE(?) AS day", ['2026-03-30 09:05:00', '2026-03-30 09:05:00', '2026-03-30 09:05:00', '2026-03-30 09:05:00']);
        assert.deepEqual(rows[0], { month: '2026-03', label: '3/30', hour: 9, day: '2026-03-30' });
    } finally { await db.promise().end(); }
});

test('non-transaction queries wait until SQLite transaction finishes', async () => {
    const db = createSqlitePool(':memory:');
    try {
        await db.promise().query('CREATE TABLE samples (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
        let started;
        const transactionStarted = new Promise(resolve => { started = resolve; });
        let finish;
        const transactionGate = new Promise(resolve => { finish = resolve; });
        const transaction = withTransaction(db, async connection => {
            await connection.query('INSERT INTO samples VALUES (?, ?)', [1, 'transaction']);
            started();
            await transactionGate;
            throw new Error('rollback transaction');
        });
        await transactionStarted;
        const outsideWrite = db.promise().query('INSERT INTO samples VALUES (?, ?)', [2, 'outside']);
        finish();
        await assert.rejects(transaction, /rollback transaction/);
        await outsideWrite;
        const [rows] = await db.promise().query('SELECT id, value FROM samples ORDER BY id');
        assert.deepEqual(rows, [{ id: 2, value: 'outside' }]);
    } finally { await db.promise().end(); }
});

