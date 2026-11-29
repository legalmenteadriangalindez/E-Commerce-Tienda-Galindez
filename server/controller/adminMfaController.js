'use strict';

const bcrypt = require('bcrypt');
const User = require('../model/user');
const mfa = require('../business/adminMfaService');
const authSession = require('../http/authSession');
const { hasPermission } = require('../config/authorization');
const { PERMISSIONS: P } = require('../config/permissions');

const CHALLENGE_MAX_AGE_MS = 10 * 60 * 1000;

async function loadAdmin(req) {
    const challenge = req.session?.adminMfaChallenge;
    const sessionUser = req.session?.user;
    const id = challenge?.userId || sessionUser?._id;
    if (!id) return null;
    if (challenge && Date.now() - Number(challenge.createdAt || 0) > CHALLENGE_MAX_AGE_MS) return null;

    const user = await User.findById(id)
        .select('+password +mfaEnabled +mfaSecretEncrypted +mfaRecoveryCodeHashes +mfaLastStep')
        .populate('rol', 'nombre permisos')
        .lean();
    if (
        !user ||
        user.estado !== 'Activo' ||
        user.verified !== true ||
        !user.rol?.nombre ||
        !hasPermission(user, P.ADMIN_ACCESS)
    ) {
        return null;
    }

    const expectedVersion = challenge?.authVersion ?? sessionUser?.authVersion ?? 0;
    if (Number(expectedVersion) !== Number(user.authVersion || 0)) return null;
    return { user, challenge };
}

async function renderSetup(req, res) {
    try {
        const actor = await loadAdmin(req);
        if (!actor) return res.redirect('/login');
        if (actor.challenge && actor.user.mfaEnabled && actor.user.mfaSecretEncrypted) {
            return res.redirect('/admin/mfa/verify');
        }
        if (actor.user.mfaEnabled && req.session.user?.adminMfaVerified) {
            return res.redirect(authSession.redirectAfterLogin(actor.user));
        }
        if (actor.user.mfaEnabled) return res.redirect('/login');

        if (!req.session.adminMfaSetup || Date.now() - req.session.adminMfaSetup.createdAt > CHALLENGE_MAX_AGE_MS) {
            req.session.adminMfaSetup = { secret: mfa.generateSecret(), createdAt: Date.now() };
        }
        return res.render('admin/auth/mfa-setup', {
            email: actor.user.email,
            secret: req.session.adminMfaSetup.secret,
            otpAuthUrl: mfa.otpAuthUrl(req.session.adminMfaSetup.secret, actor.user.email),
            message: '',
        });
    } catch (error) {
        console.error(JSON.stringify({
            event: 'admin_mfa_setup_error',
            requestId: req.requestId,
            type: error.name,
        }));
        return res.status(503).render('admin/auth/mfa-setup', {
            email: '',
            secret: '',
            otpAuthUrl: '',
            message: 'No se pudo preparar la verificación. Inténtalo de nuevo.',
        });
    }
}

async function setup(req, res) {
    const actor = await loadAdmin(req);
    const setupState = req.session?.adminMfaSetup;
    if (!actor || actor.user.mfaEnabled || !setupState?.secret ||
        Date.now() - Number(setupState.createdAt || 0) > CHALLENGE_MAX_AGE_MS) {
        return res.status(401).send('La sesión de configuración venció. Inicia sesión nuevamente.');
    }
    const renderError = (message, status = 400) =>
        res.status(status).render('admin/auth/mfa-setup', {
            email: actor.user.email,
            secret: setupState.secret,
            otpAuthUrl: mfa.otpAuthUrl(setupState.secret, actor.user.email),
            message,
        });

    if (!(await bcrypt.compare(req.body.currentPassword, actor.user.password))) {
        return renderError('La contraseña actual no es correcta.');
    }
    const step = mfa.verifyTotp(setupState.secret, req.body.code);
    if (step === null) return renderError('El código no es válido o venció. Inténtalo con el código actual.');

    const recovery = mfa.generateRecoveryCodes();
    const versionFilter = actor.user.authVersion === undefined
        ? { $or: [{ authVersion: { $exists: false } }, { authVersion: 0 }] }
        : { authVersion: actor.user.authVersion };
    const result = await User.updateOne(
        { _id: actor.user._id, ...versionFilter, mfaEnabled: { $ne: true } },
        {
            $set: {
                mfaEnabled: true,
                mfaSecretEncrypted: mfa.encryptSecret(setupState.secret, actor.user._id),
                mfaRecoveryCodeHashes: recovery.hashes,
                mfaLastStep: step,
            },
        }
    );
    if (!result.modifiedCount) return renderError('La configuración cambió. Inicia sesión nuevamente.', 409);

    delete req.session.adminMfaSetup;
    await authSession.establishAuthenticatedSession(req, actor.user, {
        adminMfaVerified: true,
        recoveryCodes: recovery.codes,
    });
    return res.redirect('/admin/mfa/recovery-codes');
}

async function renderVerify(req, res) {
    try {
        const actor = await loadAdmin(req);
        if (!actor?.challenge) return res.redirect('/login');
        if (!actor.user.mfaEnabled || !actor.user.mfaSecretEncrypted) return res.redirect('/admin/mfa/setup');
        return res.render('admin/auth/mfa-verify', { email: actor.user.email, message: '' });
    } catch {
        return res.redirect('/login');
    }
}

async function verify(req, res) {
    const actor = await loadAdmin(req);
    if (!actor?.challenge) return res.status(401).redirect('/login');
    if (!actor.user.mfaEnabled || !actor.user.mfaSecretEncrypted) return res.redirect('/admin/mfa/setup');

    let accepted = false;
    const recoveryHash = mfa.hashRecoveryCode(req.body.code);
    const recoveryHashes = Array.isArray(actor.user.mfaRecoveryCodeHashes) ? actor.user.mfaRecoveryCodeHashes : [];
    if (recoveryHash && recoveryHashes.includes(recoveryHash)) {
        const consumed = await User.updateOne(
            { _id: actor.user._id, mfaEnabled: true, mfaRecoveryCodeHashes: recoveryHash },
            { $pull: { mfaRecoveryCodeHashes: recoveryHash } }
        );
        accepted = consumed.modifiedCount > 0;
    } else {
        const secret = mfa.decryptSecret(actor.user.mfaSecretEncrypted, actor.user._id);
        const step = mfa.verifyTotp(secret, req.body.code);
        if (step !== null) {
            const consumed = await User.updateOne(
                {
                    _id: actor.user._id,
                    mfaEnabled: true,
                    $or: [{ mfaLastStep: { $exists: false } }, { mfaLastStep: { $lt: step } }],
                },
                { $set: { mfaLastStep: step } }
            );
            accepted = consumed.modifiedCount > 0;
        }
    }

    if (!accepted) {
        return res.status(401).render('admin/auth/mfa-verify', {
            email: actor.user.email,
            message: 'El código no es válido, venció o ya fue utilizado.',
        });
    }

    await authSession.establishAuthenticatedSession(req, actor.user, {
        rememberMe: actor.challenge.rememberMe,
        adminMfaVerified: true,
    });
    return res.redirect(authSession.redirectAfterLogin(actor.user));
}

async function recoveryCodes(req, res) {
    const actor = await loadAdmin(req);
    if (!actor?.user.mfaEnabled || req.session.user?.adminMfaVerified !== true) return res.redirect('/login');
    const codes = req.session.adminMfaRecoveryCodes;
    delete req.session.adminMfaRecoveryCodes;
    await new Promise((resolve, reject) => req.session.save((error) => (error ? reject(error) : resolve())));
    if (!Array.isArray(codes) || codes.length === 0) return res.redirect('/');
    return res.render('admin/auth/mfa-recovery-codes', {
        codes,
        continuePath: authSession.redirectAfterLogin(actor.user),
    });
}

module.exports = { recoveryCodes, renderSetup, renderVerify, setup, verify };
