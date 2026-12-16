const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSqlitePool } = require('../../lib/db/sqlite-pool');
const { withTransaction } = require('../../lib/db-transaction');

async function withDatabase(work) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-sqlite-'));
    const pool = createSqlitePool(path.join(directory, 'tracker.sqlite'));
    try { await work(pool); }
    finally { await pool.promise().end(); fs.rmSync(directory, { recursive: true, force: true }); }
}

test('SQLite pool matches mysql2 promise query result shape and binds values', async () => {
    await withDatabase(async pool => {
        await pool.promise().query('CREATE TABLE samples (id INTEGER PRIMARY KEY AUTOINCREMENT, value TEXT NOT NULL)');
        const [result] = await pool.promise().query('INSERT INTO samples (value) VALUES (?)', ['香港']);
        assert.equal(result.insertId, 1);
        assert.equal(result.affectedRows, 1);
        const [rows] = await pool.promise().query('SELECT id, value FROM samples WHERE id = ?', [result.insertId]);
        assert.deepEqual(rows, [{ id: 1, value: '香港' }]);
    });
});

test('SQLite transactions rollback through the existing withTransaction helper', async () => {
    await withDatabase(async pool => {
        await pool.promise().query('CREATE TABLE samples (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
        await assert.rejects(withTransaction(pool, async connection => {
            await connection.query('INSERT INTO samples (id, value) VALUES (?, ?)', [1, 'temporary']);
            throw new Error('force rollback');
        }), /force rollback/);
        const [rows] = await pool.promise().query('SELECT * FROM samples');
        assert.deepEqual(rows, []);
    });
});

test('SQLite callback query API returns rows or mutation metadata', async () => {
    await withDatabase(async pool => {
        await pool.promise().query('CREATE TABLE samples (id INTEGER PRIMARY KEY AUTOINCREMENT, value TEXT NOT NULL)');
        const result = await new Promise((resolve, reject) => {
            pool.query('INSERT INTO samples (value) VALUES (?)', ['callback'], (error, value) => error ? reject(error) : resolve(value));
        });
        assert.equal(result.insertId, 1);
        const rows = await new Promise((resolve, reject) => {
            pool.query('SELECT value FROM samples', (error, value) => error ? reject(error) : resolve(value));
        });
        assert.deepEqual(rows, [{ value: 'callback' }]);
    });
});

test('SQLite query promises expose a readable stream for bounded CSV exports', async () => {
    await withDatabase(async pool => {
        await pool.promise().query('CREATE TABLE samples (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
        await pool.promise().query('INSERT INTO samples (id, value) VALUES (?, ?), (?, ?)', [1, 'first', 2, 'second']);
        const query = pool.query('SELECT value FROM samples ORDER BY id');
        assert.equal(typeof query.stream, 'function');
        const values = [];
        await new Promise((resolve, reject) => query.stream()
            .on('data', row => values.push(row.value))
            .on('end', resolve)
            .on('error', reject));
        assert.deepEqual(values, ['first', 'second']);
    });
});

test('pool end waits for an active transaction before closing the database', async () => {
    await withDatabase(async pool => {
        await pool.promise().query('CREATE TABLE samples (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
        let releaseTransaction;
        const gate = new Promise(resolve => { releaseTransaction = resolve; });
        const transaction = pool.transaction(async connection => {
            await connection.query('INSERT INTO samples (id, value) VALUES (?, ?)', [1, 'committed']);
            await gate;
        });
        await new Promise(resolve => setImmediate(resolve));
        let ended = false;
        const closing = pool.promise().end().then(() => { ended = true; });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(ended, false);
        releaseTransaction();
        await transaction;
        await closing;
        assert.equal(ended, true);
    });
});
