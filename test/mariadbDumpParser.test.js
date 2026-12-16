const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMariaDbDump, TABLE_COLUMNS } = require('../lib/mariadb-dump/parser');
const otherSchemaStubs = Object.entries(TABLE_COLUMNS)
    .filter(([name]) => name !== 'users')
    .map(([name, columns]) => 'CREATE TABLE `' + name + '` (' + columns.map(column => '`' + column + '` varchar(255)').join(',') + ');')
    .join('\n');

const dump = `-- test dump
/*!40101 SET NAMES utf8mb4 */;
${otherSchemaStubs}
DROP TABLE IF EXISTS \`users\`;
CREATE TABLE \`users\` (
  \`id\` int NOT NULL AUTO_INCREMENT,
  \`name\` varchar(50) NOT NULL,
  \`color\` varchar(7) NOT NULL,
  \`created_at\` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB;
LOCK TABLES \`users\` WRITE;
ALTER TABLE \`users\` DISABLE KEYS;
INSERT INTO \`users\` VALUES
(1,'O''Brien, 家庭','''#123456','2026-03-30 09:05:00'),
(2,'line\\nname','#abcdef','2026-03-30 10:05:00');
ALTER TABLE \`users\` ENABLE KEYS;
UNLOCK TABLES;
`;

test('parses the supported MariaDB dump subset and multiline inserts without execution', () => {
    const parsed = parseMariaDbDump(dump);
    assert.deepEqual(parsed.tables.users.columns, ['id', 'name', 'color', 'created_at']);
    assert.deepEqual(parsed.tables.users.rows, [
        { id: 1, name: "O'Brien, 家庭", color: "'#123456", created_at: '2026-03-30 09:05:00' },
        { id: 2, name: 'line\nname', color: '#abcdef', created_at: '2026-03-30 10:05:00' }
    ]);
});

test('rejects executable SQL and unknown table shapes instead of skipping them', () => {
    assert.throws(() => parseMariaDbDump(`${dump}\nDELETE FROM users;`), /不支援|拒絕/);
    assert.throws(() => parseMariaDbDump(dump.replace('CREATE TABLE `users`', 'CREATE TABLE `unknown`')), /不支援|未知/);
});
