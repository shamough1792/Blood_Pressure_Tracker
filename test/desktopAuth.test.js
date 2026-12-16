const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createAdminAuth } = require('../middleware/adminAuth');
const { createUserActionToken, verifyUserActionToken } = require('../lib/user-action-token');
const { createApp } = require('../app');
const { createSqlitePool } = require('../lib/db/sqlite-pool');
const { runSqliteMigrations } = require('../lib/migrations-sqlite');

test('family card route fails without the desktop session secret', async () => {
    const sessionSecret = crypto.randomBytes(32).toString('base64url');
    const previousSecret = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    const db = createSqlitePool(':memory:');
    await runSqliteMigrations(db, { logger: { info() {} } });
    const [user] = await db.promise().query('INSERT INTO users (name, color) VALUES (?, ?)', ['測試使用者', '#4CAF50']);
    const adminAuth = createAdminAuth({ username: 'admin', password: 'secret', sessionSecret });
    const server = createApp({ db, adminAuth }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));

    try {
        const response = await fetch('http://127.0.0.1:' + server.address().port + '/bp/' + user.insertId);
        assert.equal(response.status, 500);
        assert.match(await response.text(), /伺服器暫時無法處理請求/);
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await db.promise().end();
        if (previousSecret === undefined) delete process.env.SESSION_SECRET;
        else process.env.SESSION_SECRET = previousSecret;
    }
});

test('family card route renders with the desktop session secret configured', async () => {
    const sessionSecret = crypto.randomBytes(32).toString('base64url');
    const previousSecret = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = sessionSecret;
    const db = createSqlitePool(':memory:');
    await runSqliteMigrations(db, { logger: { info() {} } });
    const [user] = await db.promise().query('INSERT INTO users (name, color) VALUES (?, ?)', ['測試使用者', '#4CAF50']);
    const adminAuth = createAdminAuth({ username: 'admin', password: 'secret', sessionSecret });
    const server = createApp({ db, adminAuth }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));

    try {
        const response = await fetch('http://127.0.0.1:' + server.address().port + '/bp/' + user.insertId);
        assert.equal(response.status, 200);
        assert.match(await response.text(), /測試使用者/);
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await db.promise().end();
        if (previousSecret === undefined) delete process.env.SESSION_SECRET;
        else process.env.SESSION_SECRET = previousSecret;
    }
});
