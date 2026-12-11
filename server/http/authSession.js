'use strict';

const { permissionsForRole } = require('../config/authorization');
const { PERMISSIONS: P, SYSTEM_ROLES } = require('../config/permissions');
const { DEFAULT_SESSION_MAX_AGE_MS, REMEMBERED_SESSION_MAX_AGE_MS } = require('../config/sessionPolicy');
const persistentCart = require('../business/persistentCartService');

function cartFromSession(req) {
    return Array.isArray(req.session?.cart) ? req.session.cart : [];
}

function sessionUser(user, adminMfaVerified = false) {
    const permissions = permissionsForRole(user.rol);
    const saved = {
        _id: user._id.toString(),
        authVersion: user.authVersion || 0,
        nombre: user.nombre,
        email: user.email,
        telefono: user.telefono,
        direccion: user.direccion,
        ciudad: user.ciudad,
        ubicacion: user.ubicacion,
        rol: { nombre: user.rol.nombre, permisos: permissions },
    };
    if (adminMfaVerified && permissions.includes(P.ADMIN_ACCESS)) saved.adminMfaVerified = true;
    return saved;
}

function regenerate(req) {
    return new Promise((resolve, reject) => {
        req.session.regenerate((error) => (error ? reject(error) : resolve()));
    });
}

function save(req) {
    return new Promise((resolve, reject) => {
        req.session.save((error) => (error ? reject(error) : resolve()));
    });
}

async function establishAuthenticatedSession(req, user, options = {}) {
    const cart = cartFromSession(req);
    await regenerate(req);
    req.session.user = sessionUser(user, options.adminMfaVerified === true);
    if (user.rol.nombre === SYSTEM_ROLES.CLIENT) {
        const storedCart = await persistentCart.mergeSessionCart(user._id, cart);
        req.session.cart = storedCart.cart;
        req.session.cartRevision = storedCart.revision;
        req.session.cartPersisted = true;
    } else {
        req.session.cart = cart;
    }
    const rememberClient = options.rememberMe === true && user.rol.nombre === 'Cliente';
    req.session.cookie.maxAge = rememberClient ? REMEMBERED_SESSION_MAX_AGE_MS : DEFAULT_SESSION_MAX_AGE_MS;
    if (Array.isArray(options.recoveryCodes)) req.session.adminMfaRecoveryCodes = options.recoveryCodes;
    await save(req);
}

async function beginAdminMfaChallenge(req, user, rememberMe = false) {
    const cart = cartFromSession(req);
    await regenerate(req);
    req.session.adminMfaChallenge = {
        userId: user._id.toString(),
        authVersion: user.authVersion || 0,
        createdAt: Date.now(),
        rememberMe: rememberMe === true,
    };
    req.session.cart = cart;
    await save(req);
}

function redirectAfterLogin(user) {
    const permissions = permissionsForRole(user.rol);
    if (user.rol.nombre === 'dealer') return '/dealer/orders/read';
    if (permissions.includes(P.ADMIN_ACCESS)) {
        if (permissions.includes(P.PAYMENTS_MANAGE)) return '/billing-point';
        if (permissions.includes(P.ANALYTICS_READ)) return '/admin-analytics';
        if (permissions.includes(P.CATALOG_READ)) return '/read-producto';
        if (permissions.includes(P.ORDERS_READ)) return '/read-order';
        if (permissions.includes(P.PAYMENTS_READ)) return '/admin/payments';
        if (permissions.includes(P.SALES_READ)) return '/read-sales';
        if (permissions.includes(P.DELIVERY_MANAGE)) return '/admin/delivery';
        if (permissions.includes(P.STORE_SETTINGS_MANAGE)) return '/admin/settings/shipping';
        if (permissions.includes(P.ROLES_MANAGE)) return '/read-rol';
        if (permissions.includes(P.USERS_MANAGE)) return '/read-user';
    }
    return '/';
}

module.exports = {
    beginAdminMfaChallenge,
    establishAuthenticatedSession,
    redirectAfterLogin,
    sessionUser,
};
