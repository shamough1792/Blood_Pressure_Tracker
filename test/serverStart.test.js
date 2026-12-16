const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createSqlitePool } = require('../lib/db/sqlite-pool');
const { startServer } = require('../server');

test('SQLite service starts on loopback from another working directory and closes', async () => {
    const previousEnv = Object.fromEntries(['ADMIN_USER', 'ADMIN_PASSWORD', 'SESSION_SECRET'].map(key => [key, process.env[key]]));
    process.env.ADMIN_USER = 'test-admin';
    process.env.ADMIN_PASSWORD = 'test-password';
    process.env.SESSION_SECRET = 'test-session-secret';
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-server-'));
    const db = createSqlitePool(path.join(directory, 'app.sqlite'));
    const previousDirectory = process.cwd();
    process.chdir(os.tmpdir());
    let running;
    try {
        running = await startServer({ db, port: 0, logger: { info() {}, log() {} } });
        assert.equal(running.host, '127.0.0.1');
        assert.ok(running.port > 0);
        const response = await fetch('http://127.0.0.1:' + running.port + '/ready');
        assert.deepEqual(await response.json(), { status: 'ready' });
        const keepAlive = await fetch('http://127.0.0.1:' + running.port + '/ready');
        await keepAlive.body.cancel();
        await Promise.race([
            running.close(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('服務關閉等待逾時')), 1000))
        ]);
        running = null;
    } finally {
        if (running) await running.close();
        else await db.promise().end();
        process.chdir(previousDirectory);
        for (const [key, value] of Object.entries(previousEnv)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        await fs.rm(directory, { recursive: true, force: true });
    }
});
