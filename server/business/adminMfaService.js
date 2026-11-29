'use strict';

const crypto = require('node:crypto');

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_PERIOD_SECONDS = 30;
const TOTP_WINDOW = 1;

function encryptionKey(userId, source) {
    const secret = source === 'k1' ? process.env.MFA_ENCRYPTION_KEY : process.env.SESSION_SECRET;
    if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
        throw new Error('Configura una clave de cifrado MFA aleatoria de al menos 32 bytes.');
    }
    return crypto.createHash('sha256')
        .update(`Tienda Galindez admin MFA encryption ${source} v1\0`)
        .update(secret)
        .update(String(userId))
        .digest();
}

function base32Encode(buffer) {
    let bits = 0;
    let value = 0;
    let output = '';
    for (const byte of buffer) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            output += BASE32[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
    return output;
}

function base32Decode(input) {
    const normalized = String(input || '').replace(/=+$/g, '').toUpperCase();
    if (!normalized || !/^[A-Z2-7]+$/.test(normalized)) throw new Error('Semilla MFA inválida.');
    let bits = 0;
    let value = 0;
    const output = [];
    for (const character of normalized) {
        value = (value << 5) | BASE32.indexOf(character);
        bits += 5;
        if (bits >= 8) {
            output.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(output);
}

function generateSecret() {
    return base32Encode(crypto.randomBytes(20));
}

function otpAuthUrl(secret, email) {
    const issuer = 'Tienda Galindez';
    const label = `${issuer}:${email}`;
    const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: '6', period: String(TOTP_PERIOD_SECONDS) });
    return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
}

function codeForStep(secret, step) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const digest = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
    const offset = digest[digest.length - 1] & 15;
    const value = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) |
        ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
    return String(value % 1000000).padStart(6, '0');
}

function verifyTotp(secret, token, now = Date.now()) {
    const normalized = typeof token === 'string' ? token.trim() : '';
    if (!/^\d{6}$/.test(normalized)) return null;
    const currentStep = Math.floor(now / 1000 / TOTP_PERIOD_SECONDS);
    let matchedStep = null;
    for (let offset = -TOTP_WINDOW; offset <= TOTP_WINDOW; offset += 1) {
        const step = currentStep + offset;
        if (step < 0) continue;
        const expected = Buffer.from(codeForStep(secret, step));
        const provided = Buffer.from(normalized);
        if (crypto.timingSafeEqual(expected, provided)) matchedStep = step;
    }
    return matchedStep;
}

function encryptSecret(secret, userId) {
    const source = process.env.MFA_ENCRYPTION_KEY ? 'k1' : 's1';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(userId, source), iv);
    cipher.setAAD(Buffer.from(String(userId)));
    const encrypted = Buffer.concat([cipher.update(String(secret), 'utf8'), cipher.final()]);
    return ['v1', source, iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join('.');
}

function decryptSecret(value, userId) {
    const [version, source, ivHex, tagHex, encryptedHex, extra] = String(value || '').split('.');
    if (version !== 'v1' || !['k1', 's1'].includes(source) || extra !== undefined || !/^[a-f\d]{24}$/i.test(ivHex || '') ||
        !/^[a-f\d]{32}$/i.test(tagHex || '') || !/^(?:[a-f\d]{2})+$/i.test(encryptedHex || '')) {
        throw new Error('No se pudo descifrar la configuración MFA.');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(userId, source), Buffer.from(ivHex, 'hex'));
    decipher.setAAD(Buffer.from(String(userId)));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(encryptedHex, 'hex')), decipher.final()]).toString('utf8');
}

function generateRecoveryCodes(count = 10) {
    const codes = Array.from({ length: count }, () => crypto.randomBytes(6).toString('hex').toUpperCase());
    return { codes, hashes: codes.map(hashRecoveryCode) };
}

function hashRecoveryCode(value) {
    const normalized = String(value || '').replace(/[\s-]/g, '').toUpperCase();
    if (!/^[A-F\d]{12}$/.test(normalized)) return null;
    return crypto.createHash('sha256').update(normalized).digest('hex');
}

module.exports = {
    decryptSecret,
    encryptSecret,
    generateRecoveryCodes,
    generateSecret,
    hashRecoveryCode,
    otpAuthUrl,
    verifyTotp,
};
