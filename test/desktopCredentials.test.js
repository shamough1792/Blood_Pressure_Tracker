const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDesktopCredentials, validateDesktopPassword, writeDesktopCredentials } = require('../lib/desktop-credentials');

test('first-run password becomes the existing salted scrypt credential format', () => {
    const password = 'my-secure-test-password';
    const credentials = createDesktopCredentials(password);

    assert.equal(credentials.username, 'admin');
    assert.match(credentials.passwordSalt, /^(?:[0-9a-f]{2}){16}$/);
    assert.match(credentials.passwordHash, /^(?:[0-9a-f]{2}){64}$/);
    assert.deepEqual(
        crypto.scryptSync(password, Buffer.from(credentials.passwordSalt, 'hex'), 64).toString('hex'),
        credentials.passwordHash
    );
    assert.equal(JSON.stringify(credentials).includes(password), false);
});

test('first-run password validation rejects short or non-string values', () => {
    assert.throws(() => validateDesktopPassword('short'), /至少需要 8 個字元/);
    assert.throws(() => validateDesktopPassword(''), /至少需要 8 個字元/);
    assert.throws(() => validateDesktopPassword(null), /至少需要 8 個字元/);
    assert.equal(validateDesktopPassword('eight888'), 'eight888');
});

test('credential initialization writes only the password hash and salt', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-credentials-'));
    const credentialsPath = path.join(directory, 'desktop-auth.json');
    const password = 'first-run-test-password';

    try {
        await writeDesktopCredentials(password, credentialsPath);
        const contents = await fs.readFile(credentialsPath, 'utf8');
        const credentials = JSON.parse(contents);
        assert.equal(contents.includes(password), false);
        assert.equal(credentials.username, 'admin');
        assert.equal(crypto.scryptSync(password, Buffer.from(credentials.passwordSalt, 'hex'), 64).toString('hex'), credentials.passwordHash);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});
