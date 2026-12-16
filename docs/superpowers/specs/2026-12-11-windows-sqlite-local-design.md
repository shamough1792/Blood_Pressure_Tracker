# Windows 本機版與 SQLite 設計

## 目標

提供 Windows 使用者可本機啟動的血壓追蹤應用程式，將正式資料存於使用者資料目錄的 SQLite 檔案，並可把既有 MariaDB `.sql`／`.sql.gz` 備份完整轉入。保留現有 MariaDB/Docker 部署及頁面功能。

## 已知現況

- Node.js 20、Express、EJS、mysql2；資料庫呼叫分散於路由與 `lib/`，並混用 callback、promise 和 MySQL 專屬 SQL。
- Migration 使用 MariaDB advisory lock、`information_schema` 和 MariaDB DDL。
- 提供的 `blood_new_0330.sql` 為 MariaDB 10.11 dump，包含 `users`、`records`、`admin_audit_logs`、`backup_logs`、`database_backup_reports`、`schema_migrations` 六表。檢查到前三表有 INSERT；三張管理紀錄表無 INSERT。
- 目標資料庫必須保留來源資料列、主鍵、時間值及 `records.user_id` 關聯。MariaDB migration 歷史須保存在匯入資料中，但不可直接視為 SQLite migration 已執行狀態。

## 方案與決策

採用 SQLite 單機資料庫與 Windows 桌面啟動包裝。資料庫存放在 `%LOCALAPPDATA%\BloodPressureTracker\data\tracker.sqlite`，與程式安裝位置分離。Electron 啟動本機 Express 服務並以受限權限的 BrowserWindow 顯示既有 UI；服務僅綁定 loopback。MariaDB/Docker 模式維持可用。

SQLite 與 MariaDB 經由明確資料庫 adapter 實作既有 query/promise/transaction 介面；對 dialect 差異使用可測試的 query builder/SQL helper，不以不透明的全域文字替換處理。SQLite migrations 使用獨立版本表。MariaDB dump importer 只接受已識別的 dump 子集，先預覽/驗證，於新 SQLite 檔案交易中建立及匯入全部六表；無法安全解析時拒絕，不忽略語句或覆寫既有資料。

Windows 封裝以 Electron 封裝 Node 主程序和 SQLite 原生模組，輸出可直接啟動的 x64 免安裝單一執行檔，不使用安裝器。資料固定存於 `%LOCALAPPDATA%\BloodPressureTracker`，與程式檔案分離。首次啟動若沒有本機資料庫，顯示設定引導，讓使用者設定管理員密碼並選擇預覽匯入備份或建立空白資料庫；本機只保存 scrypt 雜湊。

## 匯入安全及一致性

- 來源 SQL/SQL.GZ 唯讀；壓縮檔及解壓後內容各限制 64 MiB，避免記憶體無界成長。
- 只執行 importer 明確辨識的 CREATE TABLE、INSERT、必要 dump session/lock 指令。拒絕其他可執行 SQL、重複主鍵、缺欄位及外鍵孤兒。
- 六表 schema 和所有資料列均保留；即使來源表為空也建立對應表。
- 比較來源/目標逐表列數、主鍵範圍、外鍵檢查結果及重要時間欄位；任一不符則回滾並刪除尚未發布的新檔案。
- 成功後以同目錄 hard link 原子建立正式檔案，再移除暫存檔；已有資料庫時不覆蓋，要求使用者明確另存或先備份。
- MariaDB dump 的 `schema_migrations` 保留原始名稱/checksum/applied_at，SQLite 遷移紀錄另存。

## 驗收標準

1. 現有 MariaDB/Docker 路徑未被移除，現有功能測試維持通過。
2. SQLite adapter 支援所有應用目前使用的查詢、交易、排序、日期統計及鎖定語意；並通過同一組 service/route 行為測試。
3. 提供 SQL 與 gzip dump 的安全轉換入口；測試涵蓋有效 dump、空表、格式錯誤、未知語句、重複 ID、孤兒關聯、日期保留及目標檔已存在。
4. 匯入檢查報告只列出表名、筆數、ID 範圍、時間範圍及檢查結果，不輸出個人量測值。
5. Windows 套件在乾淨 Windows 環境啟動、開啟既有 UI、寫入/重啟後資料仍存在，且 loopback 外無法連入。
6. Windows 安裝/更新不覆蓋 `%LOCALAPPDATA%` 下的資料庫；提供本機備份與回復說明。

## 分階段

A. SQLite adapter、schema/migrations 與功能相容。
B. SQL/SQL.GZ 匯入器、暫存匯入、完整性核對及匯入測試。
C. Windows 啟動包裝、安裝建置、資料路徑和操作文件。
D. Windows x64 套件及匯入後人工驗收。

## 未納入

多裝置同步、雲端服務、遠端 LAN 存取、修改原始 MariaDB 備份、移除既有 Docker 部署。
