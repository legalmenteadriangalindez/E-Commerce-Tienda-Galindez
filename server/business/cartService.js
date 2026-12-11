'use strict';

const Product = require('../model/product');
const checkout = require('./checkoutService');
const commerce = require('./commerceShared');
const money = require('../services/money');
const productVariants = require('./productVariants');

function lineKey(item) {
    return commerce.cartLineKey(item);
}

function subtotalCents(cart = []) {
    return cart.reduce(
        (total, item) => total + money.readCents(item.precioCents, item.precio) * Number(item.cantidad || 0),
        0
    );
}

async function addProduct(cart = [], productoId, cantidad, varianteId) {
    const product = await Product.findById(productoId).populate('categoria');
    if (!product || product.activo === false) {
        throw new commerce.CommerceError('Producto no disponible para la venta.', 404);
    }

    const variant = productVariants.resolveVariant(product, varianteId);
    const nextCart = Array.isArray(cart) ? cart : [];
    const key = lineKey({ productoId, varianteId: variant?.id });
    const prior = nextCart.find((item) => lineKey(item) === key);
    const quantityForProduct = nextCart
        .filter((item) => String(item.productoId) === String(productoId))
        .reduce((sum, item) => sum + Number(item.cantidad || 0), 0);
    if (quantityForProduct + cantidad > Number(product.stock || 0)) {
        throw new commerce.CommerceError('No hay suficientes unidades disponibles.', 409);
    }

    const price = variant?.precioVentaCents ?? money.readCents(product.precioVentaCents, product.precioVenta);
    if (prior) {
        prior.cantidad += cantidad;
        prior.nombre = product.nombre;
        prior.varianteNombre = variant?.nombre;
        prior.opciones = variant?.opciones;
        prior.precio = money.fromCents(price);
        prior.precioCents = price;
    } else {
        if (nextCart.length >= 100) {
            throw new commerce.CommerceError('El carrito admite hasta 100 productos distintos.');
        }
        nextCart.push({
            _id: productoId,
            productoId,
            ...(variant ? { varianteId: variant.id, varianteNombre: variant.nombre, opciones: variant.opciones } : {}),
            nombre: product.nombre,
            precio: money.fromCents(price),
            precioCents: price,
            cantidad,
            foto: product.fotos?.[0] || '/img/default.jpg',
            categoria: product.categoria?.nombre || '',
        });
    }
    return nextCart;
}

async function updateQuantities(cart = [], rawProducts) {
    const products = commerce.normalizedCart(rawProducts);
    const currentCart = Array.isArray(cart) ? cart : [];
    for (const item of products) {
        if (!currentCart.some((old) => lineKey(old) === lineKey(item))) {
            throw new commerce.CommerceError('Producto o variante fuera del carrito.');
        }
    }

    const quantities = new Map(products.map((item) => [lineKey(item), item.cantidad]));
    const updated = currentCart.map((item) => ({
        ...item,
        cantidad: quantities.get(lineKey(item)) ?? item.cantidad,
    }));
    const priced = await checkout.quote(updated);
    const pricedByKey = new Map(
        priced.productos.map((item) => [
            lineKey({ productoId: String(item.producto), varianteId: item.varianteId }),
            item,
        ])
    );
    const repricedCart = updated.map((item) => {
        const current = pricedByKey.get(lineKey(item));
        return current
            ? {
                  ...item,
                  nombre: current.nombre,
                  varianteNombre: current.varianteNombre,
                  opciones: current.opciones,
                  precio: current.precioUnitario,
                  precioCents: current.precioUnitarioCents,
                  cantidad: current.cantidad,
              }
            : item;
    });

    return { cart: repricedCart, ...priced };
}

module.exports = { addProduct, updateQuantities, subtotalCents, lineKey };
