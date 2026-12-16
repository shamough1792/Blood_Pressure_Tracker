const TABLE_COLUMNS = Object.freeze({
    users: ['id', 'name', 'color', 'created_at'],
    records: ['id', 'high_pressure', 'low_pressure', 'heartbeat', 'recorded_at', 'user_id'],
    admin_audit_logs: ['id', 'actor', 'action', 'target_id', 'affected_count', 'status', 'details', 'created_at'],
    backup_logs: ['id', 'actor', 'format', 'record_count', 'user_count', 'checksum', 'created_at'],
    database_backup_reports: ['id', 'actor', 'source', 'completed_at', 'status', 'reference', 'checksum', 'note', 'created_at'],
    schema_migrations: ['name', 'checksum', 'applied_at']
});

function splitStatements(source) {
    const statements = [];
    let current = '', quote = null, lineComment = false, blockComment = false;
    for (let i = 0; i < source.length; i++) {
        const char = source[i], next = source[i + 1];
        if (lineComment) { if (char === '\n') { lineComment = false; current += '\n'; } continue; }
        if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i++; } continue; }
        if (quote) {
            current += char;
            if (char === '\\' && quote !== '`' && i + 1 < source.length) current += source[++i];
            else if (char === quote) {
                if (next === quote) current += source[++i];
                else quote = null;
            }
            continue;
        }
        if (char === '/' && next === '*') { blockComment = true; i++; continue; }
        if (char === '#' || (char === '-' && next === '-' && /\s/.test(source[i + 2] || ' '))) { lineComment = true; if (char === '-') i++; continue; }
        if (char === "'" || char === '"' || char === '`') { quote = char; current += char; continue; }
        if (char === ';') { if (current.trim()) statements.push(current.trim()); current = ''; continue; }
        current += char;
    }
    if (quote || blockComment) throw new Error('SQL 字串或註解未結束');
    if (current.trim()) statements.push(current.trim());
    return statements;
}

function readIdentifierList(source) {
    return source.split(',').map(part => {
        const match = part.trim().match(/^`([A-Za-z0-9_]+)`$/);
        if (!match) throw new Error('備份欄位名稱格式不支援');
        return match[1];
    });
}

function parseCreate(statement, tables) {
    const header = statement.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`([A-Za-z0-9_]+)`\s*\(/i);
    if (!header) throw new Error('CREATE TABLE 格式不支援');
    const table = header[1];
    if (!TABLE_COLUMNS[table]) throw new Error(`未知資料表：${table}`);
    if (tables[table]) throw new Error(`資料表重複定義：${table}`);
    let depth = 1, quote = null, end = -1;
    for (let i = header[0].length; i < statement.length; i++) {
        const char = statement[i], next = statement[i + 1];
        if (quote) {
            if (char === '\\') i++;
            else if (char === quote) { if (next === quote) i++; else quote = null; }
        } else if (char === "'" || char === '"' || char === '`') quote = char;
        else if (char === '(') depth++;
        else if (char === ')' && --depth === 0) { end = i; break; }
    }
    if (end < 0) throw new Error(`資料表定義未結束：${table}`);
    const body = statement.slice(header[0].length, end);
    const columns = body.split(/,(?![^()]*\))/).map(definition => {
        const column = definition.trim().match(/^`([A-Za-z0-9_]+)`\s+/);
        return column?.[1] || null;
    }).filter(Boolean);
    if (JSON.stringify(columns) !== JSON.stringify(TABLE_COLUMNS[table])) throw new Error(`資料表欄位或順序不符：${table}`);
    tables[table] = { columns, rows: [] };
}

function parseString(source, start) {
    const quote = source[start];
    let value = '';
    for (let i = start + 1; i < source.length; i++) {
        const char = source[i], next = source[i + 1];
        if (char === '\\') {
            const escaped = source[++i];
            const escapes = { '0': '\0', b: '\b', n: '\n', r: '\r', t: '\t', Z: '\x1a' };
            value += escapes[escaped] ?? escaped;
        } else if (char === quote) {
            if (next === quote) { value += quote; i++; }
            else return { value, next: i + 1 };
        } else value += char;
    }
    throw new Error('INSERT 字串未結束');
}

function parseRows(source, columns) {
    const rows = [];
    let i = 0;
    const whitespace = () => { while (/\s/.test(source[i] || '') || source[i] === ',') i++; };
    while (i < source.length) {
        whitespace();
        if (i >= source.length) break;
        if (source[i++] !== '(') throw new Error('INSERT VALUES 格式不支援');
        const values = [];
        while (true) {
            while (/\s/.test(source[i] || '')) i++;
            let value;
            if (source[i] === "'" || source[i] === '"') {
                const parsed = parseString(source, i); value = parsed.value; i = parsed.next;
            } else {
                const start = i;
                while (i < source.length && source[i] !== ',' && source[i] !== ')' && !/\s/.test(source[i])) i++;
                const token = source.slice(start, i);
                if (/^NULL$/i.test(token)) value = null;
                else if (/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(token)) {
                    value = Number(token);
                    if (!Number.isFinite(value)) throw new Error('INSERT 數值超出範圍');
                } else throw new Error('INSERT 值格式不支援');
            }
            values.push(value);
            while (/\s/.test(source[i] || '')) i++;
            if (source[i] === ',') { i++; continue; }
            if (source[i] === ')') { i++; break; }
            throw new Error('INSERT 欄位分隔格式不支援');
        }
        if (values.length !== columns.length) throw new Error('INSERT 欄位數量不符');
        rows.push(Object.fromEntries(columns.map((column, index) => [column, values[index]])));
        while (/\s/.test(source[i] || '')) i++;
        if (i < source.length && source[i] !== ',') throw new Error('INSERT 列分隔格式不支援');
    }
    return rows;
}

function parseInsert(statement, tables) {
    const match = statement.match(/^INSERT\s+(?:IGNORE\s+)?INTO\s+`([A-Za-z0-9_]+)`\s*(?:\(([^)]*)\))?\s+VALUES\s+([\s\S]+)$/i);
    if (!match) throw new Error('INSERT 格式不支援');
    const [, table, columnSource, valuesSource] = match;
    const target = tables[table];
    if (!target) throw new Error(`INSERT 找不到資料表定義：${table}`);
    const columns = columnSource ? readIdentifierList(columnSource) : target.columns;
    if (columns.length !== target.columns.length || columns.some(column => !target.columns.includes(column)) || new Set(columns).size !== columns.length) throw new Error(`INSERT 欄位不完整或重複：${table}`);
    for (const row of parseRows(valuesSource, columns)) target.rows.push(Object.fromEntries(target.columns.map(column => [column, row[column]])));
}

function parseMariaDbDump(source) {
    if (typeof source !== 'string') throw new TypeError('SQL 備份內容必須是文字');
    const tables = Object.create(null);
    for (const statement of splitStatements(source.replace(/^\uFEFF/, ''))) {
        if (/^CREATE\s+TABLE\b/i.test(statement)) { parseCreate(statement, tables); continue; }
        if (/^INSERT\s+/i.test(statement)) { parseInsert(statement, tables); continue; }
        const drop = statement.match(/^DROP\s+TABLE\s+IF\s+EXISTS\s+`([A-Za-z0-9_]+)`$/i);
        if (drop && TABLE_COLUMNS[drop[1]]) continue;
        const alter = statement.match(/^ALTER\s+TABLE\s+`([A-Za-z0-9_]+)`\s+(?:DISABLE|ENABLE)\s+KEYS$/i);
        if (alter && TABLE_COLUMNS[alter[1]]) continue;
        if (/^LOCK\s+TABLES\s+/i.test(statement)) {
            const declarations = statement.replace(/^LOCK\s+TABLES\s+/i, '').split(',');
            if (declarations.every(value => /^\s*`[A-Za-z0-9_]+`\s+(?:WRITE|READ)(?:\s+LOCAL)?\s*$/i.test(value) && TABLE_COLUMNS[value.match(/`([^`]+)`/)[1]])) continue;
        }
        if (/^UNLOCK\s+TABLES$/i.test(statement)) continue;
        if (/^SET\s+/i.test(statement)) {
            if (/^SET\s+(?:NAMES\s+[A-Za-z0-9_]+|(?:SESSION\s+)?(?:TIME_ZONE|SQL_MODE|SQL_NOTES|FOREIGN_KEY_CHECKS|UNIQUE_CHECKS|CHARACTER_SET_CLIENT|CHARACTER_SET_RESULTS|COLLATION_CONNECTION)\s*=|@[A-Za-z0-9_]+\s*=)/i.test(statement)) continue;
        }
        if (/^START\s+TRANSACTION$/i.test(statement) || /^COMMIT$/i.test(statement)) continue;
        if (/^CREATE\s+DATABASE(?:\s+IF\s+NOT\s+EXISTS)?\s+`[A-Za-z0-9_]+`$/i.test(statement)) continue;
        if (/^USE\s+`[A-Za-z0-9_]+`$/i.test(statement)) continue;
        throw new Error('拒絕不支援的 SQL 語句');
    }
    const missing = Object.keys(TABLE_COLUMNS).filter(table => !tables[table]);
    if (missing.length) throw new Error(`備份缺少資料表定義：${missing.join(', ')}`);
    return { tables };
}

module.exports = { parseMariaDbDump, TABLE_COLUMNS };
