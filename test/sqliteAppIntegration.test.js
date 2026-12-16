const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { createAdminAuth } = require('../middleware/adminAuth');
const { createSqlitePool } = require('../lib/db/sqlite-pool');
const { runSqliteMigrations } = require('../lib/migrations-sqlite');

async function request(server, url) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`);
    return { status: response.status, text: await response.text() };
}

test('SQLite-backed portal, calendar, duplicate-check, and stats routes render', async () => {
    process.env.SESSION_SECRET = 'sqlite-integration-secret';
    const db = createSqlitePool(':memory:');
    await runSqliteMigrations(db, { logger: { info() {} } });
    const [userResult] = await db.promise().query('INSERT INTO users (name, color) VALUES (?, ?)', ['測試使用者', '#4CAF50']);
    const userId = userResult.insertId;
    await db.promise().query('INSERT INTO records (high_pressure, low_pressure, heartbeat, recorded_at, user_id) VALUES (?, ?, ?, ?, ?)', [125, 78, 68, '2026-03-30 09:05:00', userId]);
    const app = createApp({ db, adminAuth: createAdminAuth({ username: 'admin', password: 'secret', sessionSecret: process.env.SESSION_SECRET }) });
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    try {
        const portal = await request(server, '/');
        assert.equal(portal.status, 200);
        const bloodPressurePage = await request(server, `/bp/${userId}`);
        assert.equal(bloodPressurePage.status, 200);
        assert.match(bloodPressurePage.text, /測試使用者/);
        const calendar = await request(server, `/records?userId=${userId}`);
        assert.equal(calendar.status, 200);
        assert.match(calendar.text, /2026-03/);
        const duplicate = await request(server, `/api/check-duplicate?userId=${userId}&date=2026-03-30&period=AM`);
        assert.deepEqual(JSON.parse(duplicate.text), { duplicate: true });
        const stats = await request(server, `/stats?userId=${userId}&range=0`);
        assert.equal(stats.status, 200);
        assert.match(stats.text, /3\/30/);
    } finally {
        await new Promise(resolve => server.close(resolve));
        await db.promise().end();
    }
});

test('SQLite-backed admin pages and CSV, Excel, JSON, and SQL exports work', async () => {
    const db = createSqlitePool(':memory:');
    await runSqliteMigrations(db, { logger: { info() {} } });
    const [user] = await db.promise().query('INSERT INTO users (name, color) VALUES (?, ?)', ['管理測試', '#4CAF50']);
    await db.promise().query('INSERT INTO records (high_pressure, low_pressure, heartbeat, recorded_at, user_id) VALUES (?, ?, ?, ?, ?)', [126, 79, 69, '2026-03-30 09:05:00', user.insertId]);
    const auth = createAdminAuth({ username: 'admin', password: 'secret', sessionSecret: 'sqlite-admin-integration' });
    const token = auth.issueToken();
    const app = createApp({ db, adminAuth: auth });
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    try {
        const base = 'http://127.0.0.1:' + server.address().port;
        const headers = { cookie: 'admin_session=' + token };
        for (const route of ['/admin', '/admin/users', '/admin/records', '/admin/backup', '/admin/activity']) {
            const response = await fetch(base + route, { headers });
            assert.equal(response.status, 200, route);
        }
        for (const route of ['/admin/export/records.csv', '/admin/export/backup.json', '/admin/export/sql']) {
            const response = await fetch(base + route, { headers });
            assert.equal(response.status, 200, route);
            assert.ok(Number(response.headers.get('content-length') || '0') >= 0);
        }
        const excel = await fetch(base + '/export/excel?userId=' + user.insertId);
        assert.equal(excel.status, 200);
        assert.match(excel.headers.get('content-type'), /spreadsheetml/);
        const [backupLogs] = await db.promise().query('SELECT COUNT(*) AS total FROM backup_logs');
        assert.equal(backupLogs[0].total, 2);
    } finally {
        await new Promise(resolve => server.close(resolve));
        await db.promise().end();
    }
});


