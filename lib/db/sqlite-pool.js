const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { Readable } = require('node:stream');
const Database = require('better-sqlite3');

function localDateTime(value = new Date()) {
    const pad = number => String(number).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
}

function asLocalDate(value) {
    if (value instanceof Date) return localDateTime(value);
    return value;
}

function formatDate(value, format) {
    if (value == null) return null;
    const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
    if (Number.isNaN(date.getTime())) return null;
    const values = {
        '%Y': String(date.getFullYear()), '%m': String(date.getMonth() + 1).padStart(2, '0'),
        '%c': String(date.getMonth() + 1), '%d': String(date.getDate()).padStart(2, '0'),
        '%e': String(date.getDate()), '%H': String(date.getHours()).padStart(2, '0'),
        '%i': String(date.getMinutes()).padStart(2, '0'), '%s': String(date.getSeconds()).padStart(2, '0')
    };
    return String(format).replace(/%[YmcdeHis]/g, token => values[token] ?? token);
}

function prepareSql(sql, values) {
    let index = 0;
    const flatValues = [];
    const expanded = String(sql).replace(/\?/g, () => {
        if (index >= values.length) throw new Error('SQL 參數數量不足');
        const value = values[index++];
        if (Array.isArray(value)) {
            if (!value.length) throw new Error('SQL 清單參數不可為空');
            flatValues.push(...value);
            return value.map(() => '?').join(', ');
        }
        flatValues.push(asLocalDate(value));
        return '?';
    });
    if (index !== values.length) throw new Error('SQL 參數數量不符');
    const translated = expanded
        .replace(/\s+FOR\s+UPDATE\b/gi, '')
        .replace(/\bINSERT\s+IGNORE\s+INTO\b/gi, 'INSERT OR IGNORE INTO')
        .replace(/DATE_ADD\(\s*(\?|[^,()]+)\s*,\s*INTERVAL\s+(\d+)\s+DAY\s*\)/gi, "datetime($1, '+$2 days')")
        .replace(/DATE_SUB\(\s*NOW\(\)\s*,\s*INTERVAL\s+(\d+)\s+DAY\s*\)/gi, "datetime(NOW(), '-$1 days')");
    return { sql: translated, values: flatValues };
}

function createSqlitePool(filename) {
    const dbPath = filename === ':memory:' ? ':memory:' : path.resolve(filename);
    if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const database = new Database(dbPath);
    const transactionContext = new AsyncLocalStorage();
    let queryQueue = Promise.resolve();

    function querySerialized(sql, values) {
        const context = transactionContext.getStore();
        if (context?.active) return Promise.resolve(runQuery(sql, values));
        const operation = queryQueue.then(() => runQuery(sql, values));
        queryQueue = operation.then(() => undefined, () => undefined);
        return operation;
    }
    database.pragma('foreign_keys = ON');
    database.pragma('busy_timeout = 5000');
    database.function('NOW', () => localDateTime());
    database.function('CURDATE', () => localDateTime().slice(0, 10));
    database.function('HOUR', value => value == null ? null : Number(String(value).slice(11, 13)));
    database.function('DATE_FORMAT', formatDate);

    const runQuery = (sql, values = []) => {
        const prepared = prepareSql(sql, Array.isArray(values) ? values : [values]);
        const statement = database.prepare(prepared.sql);
        if (statement.reader) return [statement.all(...prepared.values), []];
        const result = statement.run(...prepared.values);
        return [{ insertId: Number(result.lastInsertRowid), affectedRows: result.changes, changedRows: result.changes }, []];
    };
    const pool = {
        dialect: 'sqlite',
        query(sql, values, callback) {
            if (typeof values === 'function') { callback = values; values = []; }
            const operation = querySerialized(sql, values || []);
            if (callback) { operation.then(([result]) => callback(null, result), error => callback(error)); return undefined; }
            operation.stream = () => Readable.from((async function* () {
                const [result] = await operation;
                if (Array.isArray(result)) yield* result;
            })());
            return operation;
        },
        promise() { return promisePool; },
        on() { return pool; },
        async transaction(work) {
            const previous = queryQueue;
            let unlock;
            queryQueue = new Promise(resolve => { unlock = resolve; });
            await previous;
            const context = { active: true };
            try {
                database.exec('BEGIN IMMEDIATE');
                const result = await transactionContext.run(context, () => work(connection));
                database.exec('COMMIT');
                return result;
            } catch (error) {
                if (database.inTransaction) database.exec('ROLLBACK');
                throw error;
            } finally {
                context.active = false;
                unlock();
            }
        },
        async end(callback) {
            await queryQueue;
            database.close();
            if (callback) callback();
        }
    };
    const connection = {
        query(sql, values) { return Promise.resolve(runQuery(sql, values || [])); },
        async beginTransaction() { database.exec('BEGIN IMMEDIATE'); },
        async commit() { database.exec('COMMIT'); },
        async rollback() { if (database.inTransaction) database.exec('ROLLBACK'); },
        release() {}
    };
    const promisePool = {
        query(sql, values) { return pool.query(sql, values); },
        async getConnection() { return connection; },
        end() { return pool.end(); }
    };
    return pool;
}

module.exports = { createSqlitePool, prepareSql, localDateTime };



