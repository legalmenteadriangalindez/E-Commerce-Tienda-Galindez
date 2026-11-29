const crypto = require('crypto');
const RateLimitBucket = require('../model/rateLimitBucket');

function getEmail(req) {
    const email = req.body?.email;

    return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function getIp(req) {
    return req.ip || req.socket?.remoteAddress || 'unknown';
}

function createBucketId(scope, identity, windowNumber) {
    const secret = process.env.SESSION_SECRET;

    if (!secret) {
        throw new Error('SESSION_SECRET no está configurada');
    }

    return crypto.createHmac('sha256', secret).update(`${scope}:${identity}:${windowNumber}`).digest('hex');
}

async function incrementBucket(id, expiresAt) {
    try {
        return await RateLimitBucket.findOneAndUpdate(
            { _id: id },
            {
                $inc: { hits: 1 },
                $setOnInsert: { expiresAt },
            },
            {
                upsert: true,
                returnDocument: 'after',
                setDefaultsOnInsert: false,
            }
        ).lean();
    } catch (error) {
        // Una inserción simultánea del mismo bucket puede ganar la carrera.
        if (error.code !== 11000) {
            throw error;
        }

        return RateLimitBucket.findByIdAndUpdate(id, { $inc: { hits: 1 } }, { returnDocument: 'after' }).lean();
    }
}

function createRateLimiter(policies, message) {
    return async (req, res, next) => {
        try {
            const now = Date.now();
            const ip = getIp(req);
            const email = getEmail(req) || 'sin-correo';

            for (const policy of policies) {
                const windowNumber = Math.floor(now / policy.windowMs);
                const expiresAt = new Date((windowNumber + 1) * policy.windowMs);
                const identity =
                    policy.by === 'user'
                        ? String(req.usuarioActual?._id || req.session?.user?._id || ip)
                        : policy.by === 'mfa'
                          ? String(req.session?.adminMfaChallenge?.userId || req.session?.user?._id || ip)
                        : policy.by === 'ip'
                          ? ip
                          : email === 'sin-correo'
                            ? `${ip}:sin-correo`
                            : email;
                const id = createBucketId(policy.scope, identity, windowNumber);

                const bucket = await incrementBucket(id, expiresAt);

                if (bucket && bucket.hits > policy.limit) {
                    const retryAfter = Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000));

                    res.set('Retry-After', String(retryAfter));
                    return res.status(429).send(message);
                }
            }

            return next();
        } catch (error) {
            console.error('Error aplicando límite de intentos:', error.message);
            return res.status(503).send('No se pudo validar el límite de intentos. Inténtalo de nuevo.');
        }
    };
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const loginIpLimiter = createRateLimiter(
    [{ scope: 'login-ip', by: 'ip', limit: 30, windowMs: 15 * MINUTE }],
    'Demasiados intentos de inicio de sesión. Espera unos minutos e inténtalo de nuevo.'
);

exports.loginLimiter = (req, res, next) =>
    loginIpLimiter(req, res, () => {
        // El contador por cuenta solo aumenta tras una contraseña incorrecta.
        // Así una ráfaga dirigida al correo de otra persona no bloquea un
        // acceso con credenciales válidas.
        const email = getEmail(req) || `${getIp(req)}:sin-correo`;
        const windowNumber = Math.floor(Date.now() / (15 * MINUTE));
        const expiresAt = new Date((windowNumber + 1) * 15 * MINUTE);
        const id = createBucketId('login-account', email, windowNumber);

        req.recordLoginFailure = async () => {
            const bucket = await incrementBucket(id, expiresAt);
            return Boolean(bucket && bucket.hits > 5);
        };
        req.clearLoginAccountLimit = async () => {
            await RateLimitBucket.deleteOne({ _id: id });
        };
        return next();
    });

exports.adminMfaLimiter = createRateLimiter(
    [
        { scope: 'admin-mfa-ip', by: 'ip', limit: 40, windowMs: 15 * MINUTE },
        { scope: 'admin-mfa-challenge', by: 'mfa', limit: 12, windowMs: 15 * MINUTE },
    ],
    'Demasiados intentos de verificación. Inicia sesión de nuevo más tarde.'
);

exports.registrationLimiter = createRateLimiter(
    [
        { scope: 'register-ip', by: 'ip', limit: 20, windowMs: HOUR },
        { scope: 'register-account', by: 'account', limit: 5, windowMs: HOUR },
    ],
    'Se alcanzó el límite de registros. Inténtalo más tarde.'
);

exports.verificationLimiter = createRateLimiter(
    [
        { scope: 'verify-ip', by: 'ip', limit: 50, windowMs: 15 * MINUTE },
        { scope: 'verify-account', by: 'account', limit: 8, windowMs: 15 * MINUTE },
    ],
    'Demasiados intentos de verificación. Espera unos minutos e inténtalo de nuevo.'
);

exports.resendLimiter = createRateLimiter(
    [
        { scope: 'resend-ip', by: 'ip', limit: 30, windowMs: HOUR },
        { scope: 'resend-account', by: 'account', limit: 5, windowMs: HOUR },
        { scope: 'resend-cooldown', by: 'account', limit: 1, windowMs: MINUTE },
    ],
    'Espera antes de solicitar otro código o inténtalo más tarde.'
);

exports.passwordChangeLimiter = createRateLimiter(
    [{ scope: 'password-change-user', by: 'user', limit: 10, windowMs: 15 * MINUTE }],
    'Demasiados intentos de cambio de contraseña. Espera unos minutos e inténtalo de nuevo.'
);
