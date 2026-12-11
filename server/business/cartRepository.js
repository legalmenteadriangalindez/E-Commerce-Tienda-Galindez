'use strict';

const ShoppingCart = require('../model/shoppingCart');

async function findByUser(userId, session) {
    const query = ShoppingCart.findOne({ usuario: userId });
    return session ? query.session(session) : query;
}

async function getOrCreate(userId, session) {
    const query = ShoppingCart.findOneAndUpdate(
        { usuario: userId },
        { $setOnInsert: { usuario: userId, items: [], estado: 'VACIO', revision: 0 } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, session }
    );
    try {
        return await query;
    } catch (error) {
        if (error.code !== 11000) throw error;
        return findByUser(userId, session);
    }
}

function replaceIfRevision(cart, items, estado) {
    return ShoppingCart.findOneAndUpdate(
        { _id: cart._id, revision: Number(cart.revision || 0) },
        { $set: { items, estado }, $inc: { revision: 1 } },
        { returnDocument: 'after', runValidators: true }
    );
}

async function consumeOrderItems(userId, orderItems, session) {
    if (!userId || !Array.isArray(orderItems)) return false;
    const purchased = orderItems.filter(
        (item) => item.carritoLineaId && Number.isSafeInteger(Number(item.cantidad)) && Number(item.cantidad) > 0
    );
    if (!purchased.length) return false;

    const cart = await findByUser(userId, session);
    if (!cart) return false;

    let changed = false;
    for (const item of purchased) {
        const line = cart.items.id(item.carritoLineaId);
        if (
            !line ||
            String(line.producto) !== String(item.producto) ||
            String(line.varianteId || '') !== String(item.varianteId || '')
        ) {
            continue;
        }
        line.cantidad -= Number(item.cantidad);
        if (line.cantidad <= 0) line.deleteOne();
        changed = true;
    }

    if (!changed) return false;
    cart.estado = cart.items.length ? 'ACTIVO' : 'COMPLETADO';
    cart.revision = Number(cart.revision || 0) + 1;
    await cart.save(session ? { session } : undefined);
    return true;
}

module.exports = { findByUser, getOrCreate, replaceIfRevision, consumeOrderItems };
