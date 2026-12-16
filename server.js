require('dotenv').config();
const { createApp } = require('./app');
const defaultDb = require('./db');
const { runMigrations } = require('./lib/migrations');
const { runSqliteMigrations } = require('./lib/migrations-sqlite');

async function startServer({ db = defaultDb, host, port, logger = console, adminAuth, app = createApp({ db, adminAuth }) } = {}) {
    await (db.dialect === 'sqlite' ? runSqliteMigrations(db, { logger }) : runMigrations(db, { logger }));
    const listenHost = host || (db.dialect === 'sqlite' ? '127.0.0.1' : (process.env.HOST || '0.0.0.0'));
    const listenPort = port ?? Number(process.env.PORT || 3000);
    const server = await new Promise((resolve, reject) => {
        const instance = app.listen(listenPort, listenHost, () => resolve(instance));
        instance.once('error', reject);
    });
    const address = server.address();
    logger.log('Server running at http://' + listenHost + ':' + address.port);
    return {
        server,
        host: listenHost,
        port: address.port,
        async close() {
            const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
            server.closeAllConnections?.();
            await closed;
            await db.promise().end();
        }
    };
}

if (require.main === module) {
    let running;
    startServer().then(value => { running = value; }).catch(async error => {
        console.error('服務啟動失敗：', error.message);
        await defaultDb.promise().end().catch(() => {});
        process.exitCode = 1;
    });

    async function shutdown(signal) {
        console.log('收到 ' + signal + '，正在停止服務…');
        if (!running) return;
        const timeout = setTimeout(() => process.exit(1), 10000);
        timeout.unref();
        try { await running.close(); process.exit(0); }
        catch (error) { console.error('停止服務失敗：', error.message); process.exit(1); }
    }
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { startServer };
