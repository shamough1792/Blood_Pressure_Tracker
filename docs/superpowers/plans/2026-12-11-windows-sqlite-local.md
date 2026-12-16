# Windows 本機版 SQLite 實作計劃

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:executing-plans 逐任務實作。步驟使用複選框追蹤。

**目標：** 保留原網站與 MariaDB 部署，同時提供資料存於 Windows 本機 SQLite 的桌面啟動版本，並可安全轉入完整 MariaDB SQL/SQL.GZ 備份。

**架構：** 以 adapter 維持現有資料庫呼叫契約，為 SQLite 建立獨立 schema 與 migrations；透過白名單 dump parser 將 MariaDB 備份匯入新 SQLite 檔案並核對。Electron 啟動 loopback Express 並以 BrowserWindow 顯示 UI，使用者資料存於 `%LOCALAPPDATA%`。

**技術棧：** Node.js/Express、MariaDB mysql2、better-sqlite3、Electron builder、Node test runner。

---

## 文件與檔案責任

- 建立 `docs/superpowers/specs/2026-12-11-windows-sqlite-local-design.md`：設計決策與驗收標準。
- 建立 `lib/db/`：MariaDB/SQLite adapter、SQL dialect helpers、transaction boundary。
- 建立 `lib/migrations-sqlite.js` 與 `sqlite/` schema migrations：SQLite 獨立 schema 版本。
- 建立 `lib/mariadb-dump/`：gzip、dump lexer/parser、白名單 schema/import、核對報告。
- 建立 Electron 首次啟動匯入預覽、確認流程；拒絕覆蓋既有 DB。
- 建立 Windows/Electron 啟動檔與 builder 設定：只綁定 loopback，資料放 LOCALAPPDATA。
- 修改 `server.js`、`db.js`、`app.js`、`routes/`、`lib/`：透過 adapter 和 dialect helpers 支援兩種後端，保留 MariaDB 預設行為。
- 修改 `package.json`、`package-lock.json`：SQLite/打包相依套件與 Windows scripts。
- 修改 `README.md`：雙部署模式、匯入、資料位置、備份/還原與限制。
- 建立 `test/db/`、`test/mariadbDumpImport.test.js`、`test/serverStart.test.js`：行為及匯入回歸。

### 任務 1：SQLite driver 與 Windows 打包可行性

- [x] 用 Node.js 22、Windows x64 執行 SQLite 開啟/寫入/關閉，並以 Electron 43 native ABI 實際啟動封裝版。
- [x] 新增 adapter contract 測試，涵蓋 query 結果形狀、參數綁定、transaction rollback、回呼及關閉時等待交易完成。
- [x] 新增 SQLite adapter/schema 實作並通過測試。
- [x] Electron 43.9.2、better-sqlite3 12.11.1 重建成功；`npm run dist:win` 產出可啟動套件。

### 任務 2：雙資料庫選擇與 SQLite migrations

- [x] SQLite migration 測試涵蓋六表 schema、外鍵及 MariaDB/SQLite migration history 分離。
- [x] 實作 SQLite migration schema、版本表及 `%LOCALAPPDATA%` 本機路徑。
- [x] 測試 MariaDB 預設及明確 SQLite mode 路徑選擇。
- [x] app startup 接入兩種 migrations，保留 MariaDB 路徑。

### 任務 3：SQLite SQL dialect 相容

- [x] 清查 production SQL，為 DATE_ADD、DATE_SUB、DATE_FORMAT、DATE/HOUR、`FOR UPDATE`、`INSERT IGNORE` 及結果 metadata 寫 dialect 測試。
- [x] 實作 SQLite dialect helper；交易使用 BEGIN IMMEDIATE/commit/rollback，MariaDB 保持既有交易流程。
- [x] 執行 SQLite service/route 行為測試，修正 callback、promise 與匯出串流介面落差。
- [x] 保持原有 MariaDB 預設路徑和 UI；完整測試套件通過，MariaDB 外部服務測試因未設定服務而略過。

### 任務 4：SQL dump parser

- [x] 建立 parser 測試，涵蓋支援 dump 子集、多列/多行 INSERT、字串與註解中的分號及 Unicode。
- [x] 建立拒絕測試，涵蓋未知可執行 SQL、未知表結構與不支援的語句；只接受明確支援的 dump 子集。
- [x] 實作 gzip 解壓與 tokenizer；只解析安全支援的 dump 語句，不執行任意 SQL。
- [x] 將六張表映射至固定 SQLite schema；實際匯入確認保留 ID、時間字面值與 migration history，並建立空管理表。

### 任務 5：原子匯入與核對

- [x] 建立匯入測試：資料列、ID、外鍵、metadata、孤兒記錄拒絕及暫存資料庫清理。
- [x] 測試既有目標檔不覆蓋、失敗時不建立目標資料庫，來源檔只讀。
- [x] 以 sibling temporary file 匯入，核對逐列指紋、筆數/ID/時間摘要及 foreign_key_check；成功後以同目錄 hard link 原子建立且不覆蓋既有檔。
- [x] Electron 首次啟動提供唯讀預覽與明確確認；預覽只列表名、筆數及 ID/時間範圍。

### 任務 6：Windows 啟動及桌面封裝

- [x] 測試 server 挑選可用 loopback port、跨工作目錄啟動、readiness 與關閉；Electron 資料路徑固定在 LOCALAPPDATA。
- [x] 建立 Electron main process，sandbox/contextIsolation、停用 nodeIntegration、限制同源 loopback navigation，並啟停 Express。
- [x] 設定 Windows x64 免安裝單一執行檔；資料庫位於程式目錄外，封裝排除 `.env`。
- [x] 加入 Windows x64 build、Electron native rebuild 與測試 scripts。

### 任務 7：文件與整合驗收

- [x] README 說明 Windows 安裝、首次 SQL/SQL.GZ 匯入、資料路徑、備份及 MariaDB 舊路徑。
- [x] 支援的 MariaDB dump 單元測試通過；使用者備份已依核准匯入正式 SQLite 檔並驗證六表及外鍵。
- [x] `npm test`（88 通過、0 失敗、1 略過）、Windows x64 installer build、unpacked app `/ready` 與本機資料重啟持久性已通過；正式 DB 唯讀核對通過。
- [ ] 尚未實際在乾淨 Windows 環境驗收首次設定引導與免安裝 ZIP。
- [x] 檢查 Git diff/status，確認資料庫、來源備份、`.env` 與安裝產物未加入版本控制。
