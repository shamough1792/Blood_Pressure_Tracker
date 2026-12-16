const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { splitSql } = require('./migrations');

async function runSqliteMigrations(pool, { directory = path.join(__dirname, '..', 'sqlite'), logger = console } = {}) {
    const connection = await pool.promise().getConnection();
    try {
        await connection.query('CREATE TABLE IF NOT EXISTS app_schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
        const [history] = await connection.query('SELECT name, checksum FROM app_schema_migrations');
        const files = (await fs.readdir(directory)).filter(name => /^migration-\d{3}-.+\.sql$/.test(name)).sort();
        const applied = [];
        for (const name of files) {
            const sql = (await fs.readFile(path.join(directory, name), 'utf8')).replace(/\r\n/g, '\n');
            const checksum = crypto.createHash('sha256').update(sql).digest('hex');
            const previous = history.find(row => row.name === name);
            if (previous) {
                if (previous.checksum !== checksum) throw new Error(`已執行的 SQLite 升級檔案內容已變更：${name}`);
                continue;
            }
            await connection.beginTransaction();
            try {
                for (const statement of splitSql(sql)) await connection.query(statement);
                await connection.query('INSERT INTO app_schema_migrations (name, checksum) VALUES (?, ?)', [name, checksum]);
                await connection.commit();
                applied.push(name);
            } catch (error) {
                await connection.rollback();
                throw new Error(`SQLite 資料庫升級失敗：${name}（${error.message}）`, { cause: error });
            }
        }
        logger.info(`SQLite 資料庫升級檢查完成，新增 ${applied.length} 項`);
        return applied;
    } finally { connection.release(); }
}

module.exports = { runSqliteMigrations };

