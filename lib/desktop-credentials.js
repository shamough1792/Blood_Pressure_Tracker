const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

function validateDesktopPassword(password) {
    if (typeof password !== 'string' || password.length < 8) {
        throw new Error('管理員密碼至少需要 8 個字元');
    }
    return password;
}

function createDesktopCredentials(password) {
    validateDesktopPassword(password);
    const passwordSalt = crypto.randomBytes(16);
    return {
        username: 'admin',
        passwordSalt: passwordSalt.toString('hex'),
        passwordHash: crypto.scryptSync(password, passwordSalt, 64).toString('hex')
    };
}

async function writeDesktopCredentials(password, credentialsPath) {
    const credentials = createDesktopCredentials(password);
    await fs.mkdir(path.dirname(credentialsPath), { recursive: true });
    await fs.writeFile(credentialsPath, JSON.stringify(credentials), { mode: 0o600 });
    return credentials;
}

module.exports = { validateDesktopPassword, createDesktopCredentials, writeDesktopCredentials };
