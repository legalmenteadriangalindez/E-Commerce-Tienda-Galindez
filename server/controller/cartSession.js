const cartService = require('../business/cartService');
const persistentCart = require('../business/persistentCartService');
const { SYSTEM_ROLES } = require('../config/permissions');

function persistsForUser(req) {
    return req.session?.user?.rol?.nombre === SYSTEM_ROLES.CLIENT;
}

function applyCart(req, result) {
    req.session.cart = result.cart;
    if (Number.isSafeInteger(result.revision)) req.session.cartRevision = result.revision;
    if (persistsForUser(req)) req.session.cartPersisted = true;
    return result.cart;
}

function saveSession(req) {
    return new Promise((resolve, reject) => req.session.save((error) => (error ? reject(error) : resolve())));
}

function invalidateCheckoutKeys(req) {
    delete req.session.claveIdempotenciaCaja;
    delete req.session.claveCheckout;
    delete req.session.checkoutCartRevision;
}

async function getCart(req) {
    if (!persistsForUser(req)) {
        if (!Array.isArray(req.session.cart)) req.session.cart = [];
        return req.session.cart;
    }
    const hasLegacySessionCart =
        req.session.cartPersisted !== true && !Number.isSafeInteger(req.session.cartRevision);
    const result = hasLegacySessionCart
        ? await persistentCart.mergeSessionCart(req.session.user._id, req.session.cart || [])
        : await persistentCart.load(req.session.user._id);
    return applyCart(req, result);
}

async function addProduct(req, productoId, cantidad, varianteId) {
    if (persistsForUser(req)) {
        const result = await persistentCart.addProduct(req.session.user._id, productoId, cantidad, varianteId);
        applyCart(req, result);
    } else {
        req.session.cart = await cartService.addProduct(req.session.cart || [], productoId, cantidad, varianteId);
    }
    invalidateCheckoutKeys(req);
    await saveSession(req);
    return req.session.cart;
}

async function removeProduct(req, productoId, varianteId) {
    if (persistsForUser(req)) {
        applyCart(req, await persistentCart.removeProduct(req.session.user._id, productoId, varianteId));
    } else {
        req.session.cart = (req.session.cart || []).filter(
            (item) =>
                String(item.productoId) !== String(productoId) ||
                (varianteId ? String(item.varianteId || '') !== String(varianteId) : false)
        );
    }
    invalidateCheckoutKeys(req);
    await saveSession(req);
    return req.session.cart;
}

async function updateCartQuantities(req) {
    const updated = persistsForUser(req)
        ? await persistentCart.updateQuantities(req.session.user._id, req.body.productos)
        : await cartService.updateQuantities(req.session.cart || [], req.body.productos);
    applyCart(req, updated);
    invalidateCheckoutKeys(req);
    await saveSession(req);
    return { ...updated, cart: req.session.cart };
}

module.exports = {
    invalidateCheckoutKeys,
    saveSession,
    getCart,
    addProduct,
    removeProduct,
    updateCartQuantities,
    persistsForUser,
};
