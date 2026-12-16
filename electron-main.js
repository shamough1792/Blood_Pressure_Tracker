const { app, BrowserWindow, dialog, ipcMain, screen } = require('electron');
const crypto = require('node:crypto');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const appDataPath = path.join(localAppData, 'BloodPressureTracker');
const databasePath = path.join(appDataPath, 'data', 'tracker.sqlite');
const credentialsPath = path.join(appDataPath, 'desktop-auth.json');
const startupErrorPath = path.join(appDataPath, 'startup-error.txt');

fsSync.mkdirSync(appDataPath, { recursive: true });
app.setName('Blood Pressure Tracker');
app.setPath('userData', appDataPath);
const hasSingleInstanceLock = app.requestSingleInstanceLock();
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_PATH = databasePath;

let runningServer;
let mainWindow;
let quitting = false;
let startupInProgress = true;

function createMainWindow() {
    const origin = 'http://127.0.0.1:' + runningServer.port;
    const workArea = screen.getPrimaryDisplay().workAreaSize;
    const window = new BrowserWindow({
        width: Math.min(1440, workArea.width - 64),
        height: Math.min(960, workArea.height - 64),
        minWidth: 800,
        minHeight: 600,
        autoHideMenuBar: true,
        show: false,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true
        }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => {
        try { if (new URL(url).origin !== origin) event.preventDefault(); }
        catch { event.preventDefault(); }
    });
    window.once('ready-to-show', () => window.show());
    return window.loadURL(origin).then(() => window);
}

function restoreMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return true;
}

async function loadCredentials() {
    try {
        return JSON.parse(await fs.readFile(credentialsPath, 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw new Error('無法讀取本機管理員登入設定：' + (error.code || error.message));
    }
    return null;
}

async function runFirstSetup({ allowImport }) {
    let selectedBackup = null;
    let previewedBackupPath = null;
    let completed = false;
    const workArea = screen.getPrimaryDisplay().workAreaSize;
    const setupWindow = new BrowserWindow({
        width: Math.min(900, workArea.width - 64),
        height: Math.min(900, workArea.height - 64),
        minWidth: 620,
        minHeight: 620,
        resizable: true,
        autoHideMenuBar: true,
        show: false,
        title: '首次設定 - Blood Pressure Tracker',
        webPreferences: {
            preload: path.join(__dirname, 'first-run-preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true
        }
    });
    ipcMain.handle('first-run:select-backup', async event => {
        if (event.sender !== setupWindow.webContents) return null;
        const selection = await dialog.showOpenDialog(setupWindow, {
            title: '選擇 MariaDB 備份', properties: ['openFile'],
            filters: [{ name: 'MariaDB 備份', extensions: ['sql', 'gz'] }, { name: '所有檔案', extensions: ['*'] }]
        });
        selectedBackup = selection.canceled ? null : selection.filePaths[0];
        previewedBackupPath = null;
        return selectedBackup ? path.basename(selectedBackup) : null;
    });
    ipcMain.handle('first-run:complete', async (event, { password, confirmPassword, importBackup, confirmImport }) => {
        if (event.sender !== setupWindow.webContents) return { error: '設定視窗無效。' };
        if (typeof password !== 'string' || password.length < 8) return { error: '管理員密碼至少需要 8 個字元。' };
        if (password !== confirmPassword) return { error: '兩次輸入的密碼不一致。' };
        if (importBackup && !allowImport) return { error: '目前資料庫已存在，不能在此匯入另一份備份。' };
        if (importBackup && !selectedBackup) return { error: '請先選擇 SQL 或 SQL.GZ 備份。' };
        try {
            const setStatus = message => setupWindow.webContents.send('first-run:status', message);
            setStatus('正在準備首次設定…');
            let importReport = null;
            if (importBackup) {
                const { previewMariaDbDumpFile, importMariaDbDumpFile } = require('./lib/mariadb-dump/importer');
                if (!confirmImport || previewedBackupPath !== selectedBackup) {
                    setStatus('正在檢查備份內容，請稍候…');
                    const preview = await previewMariaDbDumpFile(selectedBackup);
                    previewedBackupPath = selectedBackup;
                    return { preview: { source: preview.source, tables: preview.tables } };
                }
                setStatus('正在匯入並核對資料，資料量較多時需要一些時間…');
                importReport = await importMariaDbDumpFile(selectedBackup, databasePath);
            }
            setStatus('正在保存設定並啟動本機服務…');
            const { writeDesktopCredentials } = require('./lib/desktop-credentials');
            await writeDesktopCredentials(password, credentialsPath);
            completed = true;
            return { ok: true, importReport };
        } catch (error) {
            return { error: error.message || '首次設定失敗，請檢查備份檔後重試。' };
        }
    });
    await setupWindow.loadFile(path.join(__dirname, 'first-run-setup.html'), { query: { allowImport: String(allowImport) } });
    setupWindow.once('ready-to-show', () => setupWindow.show());
    await new Promise(resolve => setupWindow.once('closed', resolve));
    ipcMain.removeHandler('first-run:select-backup');
    ipcMain.removeHandler('first-run:complete');
    if (!completed) throw new Error('首次設定尚未完成。');
    return true;
}

async function startDesktop() {
    try {
        let credentials = await loadCredentials();
        let firstRun = false;
        try { await fs.access(databasePath); }
        catch (error) { if (error.code !== 'ENOENT') throw error; firstRun = true; }
        if (!credentials || firstRun) {
            await runFirstSetup({ allowImport: firstRun });
            credentials = await loadCredentials();
        }
        const { createAdminAuth } = require('./middleware/adminAuth');
        const sessionSecret = crypto.randomBytes(32).toString('base64url');
        process.env.SESSION_SECRET = sessionSecret;
        const adminAuth = createAdminAuth({
            ...credentials,
            sessionSecret
        });

        const { startServer } = require('./server');
        runningServer = await startServer({ port: 0, adminAuth });
        await fs.rm(startupErrorPath, { force: true });
        mainWindow = await createMainWindow();
        startupInProgress = false;
    } catch (error) {
        startupInProgress = false;
        await fs.mkdir(appDataPath, { recursive: true }).catch(() => {});
        await fs.writeFile(startupErrorPath, String(error.message || '啟動失敗')).catch(() => {});
        await dialog.showMessageBox({
            type: 'error',
            title: '無法啟動',
            message: error.message || '本機服務啟動失敗。',
            buttons: ['確定']
        });
        app.quit();
    }
}

if (hasSingleInstanceLock) {
    app.whenReady().then(startDesktop);
    app.on('second-instance', () => {
        if (!restoreMainWindow() && runningServer) {
            createMainWindow().then(window => { mainWindow = window; });
        }
    });
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0 && runningServer) {
            createMainWindow().then(window => { mainWindow = window; });
        }
    });
    app.on('window-all-closed', () => {
        if (!startupInProgress && process.platform !== 'darwin') app.quit();
    });
    app.on('before-quit', event => {
        if (quitting || !runningServer) return;
        event.preventDefault();
        quitting = true;
        runningServer.close().finally(() => app.exit(0));
    });
} else app.quit();
