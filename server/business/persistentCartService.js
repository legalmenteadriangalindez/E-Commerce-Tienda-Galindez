'use strict';

const Product = require('../model/product');
const money = require('../services/money');
const cartService = require('./cartService');
const commerce = require('./commerceShared');
const repository = require('./cartRepository');

const MAX_WRITE_ATTEMPTS = 6;

function storedItems(items) {
    return items.map((item) => ({
        ...(item.carritoLineaId ? { _id: item.carritoLineaId } : {}),
        producto: String(item.productoId),
        ...(item.varianteId ? { varianteId: String(item.varianteId) } : {}),
        cantidad: Number(item.cantidad),
    }));
}

async function hydrate(cartDocument) {
    const lines = Array.isArray(cartDocument?.items) ? cartDocument.items : [];
    if (!lines.length) return [];

    const productIds = [...new Set(lines.map((line) => String(line.producto)))];
    const products = await Product.find({ _id: { $in: productIds } })
        .select('nombre activo stock precioVenta precioVentaCents fotos categoria variantesActivas variantes')
        .populate('categoria', 'nombre')
        .lean();
    const byId = new Map(products.map((product) => [String(product._id), product]));
    const quantities = new Map();
    for (const line of lines) {
        const productId = String(line.producto);
        quantities.set(productId, (quantities.get(productId) || 0) + Number(line.cantidad || 0));
    }

    return lines.map((line) => {
        const productId = String(line.producto);
        const product = byId.get(productId);
        const variantId = line.varianteId ? String(line.varianteId) : '';
        const variant = variantId ? product?.variantes?.find((item) => String(item._id) === variantId) : null;
        const basePrice = product ? money.readCents(product.precioVentaCents, product.precioVenta) : 0;
        const price = variant?.precioVentaCents ?? basePrice;
        const variantRequired = product?.variantesActivas === true;
        const available = Boolean(
            product &&
            product.activo !== false &&
            Number(product.stock || 0) >= (quantities.get(productId) || 0) &&
            (!variantRequired || (variant && variant.activo !== false && variant.disponible !== false)) &&
            (!variantId || variant)
        );

        return {
            _id: productId,
            productoId: productId,
            ...(variantId ? { varianteId: variantId } : {}),
            carritoLineaId: String(line._id),
            nombre: product?.nombre || 'Producto no disponible',
            ...(variantId
                ? { varianteNombre: variant?.nombre || 'Variante no disponible', opciones: variant?.opciones || [] }
                : {}),
            precioCents: price,
            precio: money.fromCents(price),
            cantidad: Number(line.cantidad),
            foto: product?.fotos?.[0] || '/img/default.jpg',
            categoria: product?.categoria?.nombre || '',
            disponible: available,
        };
    });
}

async function load(userId) {
    const document = await repository.getOrCreate(userId);
    return { cart: await hydrate(document), revision: Number(document.revision || 0) };
}

async function mutate(userId, transform) {
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
        const document = await repository.getOrCreate(userId);
        const current = await hydrate(document);
        const result = await transform(current);
        const nextCart = Array.isArray(result) ? result : result.cart;
        if (!Array.isArray(nextCart)) throw new TypeError('La operación del carrito no devolvió una lista válida.');
        const state = nextCart.length ? 'ACTIVO' : 'VACIO';
        const saved = await repository.replaceIfRevision(document, storedItems(nextCart), state);
        if (saved) {
            return {
                ...(Array.isArray(result) ? {} : result),
                cart: await hydrate(saved),
                revision: Number(saved.revision || 0),
            };
        }
    }
    throw new commerce.CommerceError('El carrito cambió desde otro dispositivo. Inténtalo de nuevo.', 409);
}

function addProduct(userId, productId, quantity, variantId) {
    return mutate(userId, async (cart) => ({
        cart: await cartService.addProduct(cart, String(productId), quantity, variantId),
    }));
}

function removeProduct(userId, productId, variantId) {
    return mutate(userId, (cart) => ({
        cart: cart.filter(
            (item) =>
                String(item.productoId) !== String(productId) ||
                (variantId ? String(item.varianteId || '') !== String(variantId) : false)
        ),
    }));
}

function updateQuantities(userId, rawProducts) {
    return mutate(userId, async (cart) => cartService.updateQuantities(cart, rawProducts));
}

function mergeSessionCart(userId, sessionCart = []) {
    return mutate(userId, (cart) => {
        const merged = new Map(
            cart.map((item) => [commerce.cartLineKey(item), { ...item, cantidad: Number(item.cantidad) }])
        );
        for (const item of Array.isArray(sessionCart) ? sessionCart : []) {
            const productoId = String(item?.productoId || item?.producto || '');
            const varianteId = item?.varianteId ? String(item.varianteId) : '';
            const cantidad = Number(item?.cantidad);
            if (
                !commerce.isValidObjectId(productoId) ||
                (varianteId && !commerce.isValidObjectId(varianteId)) ||
                !Number.isSafeInteger(cantidad) ||
                cantidad < 1 ||
                cantidad > 999
            ) {
                continue;
            }
            const key = commerce.cartLineKey({ productoId, varianteId });
            const existing = merged.get(key);
            if (existing) {
                const total = existing.cantidad + cantidad;
                if (total > 999) throw new commerce.CommerceError('La cantidad combinada supera el máximo permitido.');
                existing.cantidad = total;
            } else {
                if (merged.size >= 100)
                    throw new commerce.CommerceError('El carrito admite hasta 100 productos distintos.');
                merged.set(key, { productoId, ...(varianteId ? { varianteId } : {}), cantidad });
            }
        }
        return [...merged.values()];
    });
}

module.exports = {
    load,
    addProduct,
    removeProduct,
    updateQuantities,
    mergeSessionCart,
    consumeOrderItems: repository.consumeOrderItems,
};
