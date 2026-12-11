'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Product = require('../server/model/product');
const ShoppingCart = require('../server/model/shoppingCart');
const repository = require('../server/business/cartRepository');
const persistentCart = require('../server/business/persistentCartService');
const cartSession = require('../server/controller/cartSession');

const userId = '507f1f77bcf86cd799439011';
const productId = '507f1f77bcf86cd799439012';
const variantId = '507f1f77bcf86cd799439013';
const lineId = '507f1f77bcf86cd799439014';
const secondProductId = '507f1f77bcf86cd799439015';
const secondLineId = '507f1f77bcf86cd799439016';

function queryResult(products) {
    return {
        select() {
            return this;
        },
        populate() {
            return this;
        },
        lean() {
            return Promise.resolve(products);
        },
    };
}

test('persiste solo IDs y cantidad; al recuperar calcula el nombre y precio actuales de la variante', async (t) => {
    const product = {
        _id: new mongoose.Types.ObjectId(productId),
        nombre: 'Camiseta',
        activo: true,
        stock: 5,
        precioVentaCents: 20000,
        fotos: ['/img/camiseta.jpg'],
        variantesActivas: true,
        variantes: [
            {
                _id: new mongoose.Types.ObjectId(variantId),
                nombre: 'Talla: M',
                opciones: [{ atributo: 'Talla', valor: 'M' }],
                precioVentaCents: 22500,
                activo: true,
                disponible: true,
            },
        ],
    };
    const initial = {
        _id: new mongoose.Types.ObjectId(lineId),
        usuario: new mongoose.Types.ObjectId(userId),
        items: [],
        estado: 'VACIO',
        revision: 0,
    };
    let savedInput;
    t.mock.method(repository, 'getOrCreate', async () => initial);
    t.mock.method(repository, 'replaceIfRevision', async (_cart, items, estado) => {
        savedInput = items;
        return {
            ...initial,
            items: items.map((item) => ({ ...item, _id: new mongoose.Types.ObjectId(lineId) })),
            estado,
            revision: 1,
        };
    });
    t.mock.method(Product, 'findById', () => ({ populate: async () => product }));
    t.mock.method(Product, 'find', () => queryResult([product]));

    const result = await persistentCart.addProduct(userId, productId, 1, variantId);

    assert.deepEqual(savedInput, [{ producto: productId, varianteId: variantId, cantidad: 1 }]);
    assert.equal(result.revision, 1);
    assert.equal(result.cart[0].nombre, 'Camiseta');
    assert.equal(result.cart[0].varianteNombre, 'Talla: M');
    assert.equal(result.cart[0].precioCents, 22500);
    assert.equal(result.cart[0].carritoLineaId, lineId);
});

test('la confirmación consume solo la cantidad de la línea comprada y conserva el resto', async (t) => {
    const cart = new ShoppingCart({
        usuario: new mongoose.Types.ObjectId(userId),
        items: [
            {
                _id: new mongoose.Types.ObjectId(lineId),
                producto: new mongoose.Types.ObjectId(productId),
                varianteId: new mongoose.Types.ObjectId(variantId),
                cantidad: 3,
            },
        ],
        estado: 'ACTIVO',
        revision: 4,
    });
    t.mock.method(ShoppingCart, 'findOne', () => ({ session: async () => cart }));
    t.mock.method(cart, 'save', async () => cart);

    const changed = await repository.consumeOrderItems(
        userId,
        [{ producto: productId, varianteId: variantId, carritoLineaId: lineId, cantidad: 2 }],
        { transaction: true }
    );

    assert.equal(changed, true);
    assert.equal(cart.items.length, 1);
    assert.equal(cart.items[0].cantidad, 1);
    assert.equal(cart.estado, 'ACTIVO');
    assert.equal(cart.revision, 5);
});

test('marca el carrito completado cuando la compra confirmada consume la última unidad', async (t) => {
    const cart = new ShoppingCart({
        usuario: new mongoose.Types.ObjectId(userId),
        items: [
            {
                _id: new mongoose.Types.ObjectId(lineId),
                producto: new mongoose.Types.ObjectId(productId),
                varianteId: new mongoose.Types.ObjectId(variantId),
                cantidad: 1,
            },
        ],
        estado: 'ACTIVO',
        revision: 0,
    });
    t.mock.method(ShoppingCart, 'findOne', () => ({ session: async () => cart }));
    t.mock.method(cart, 'save', async () => cart);

    await repository.consumeOrderItems(
        userId,
        [{ producto: productId, varianteId: variantId, carritoLineaId: lineId, cantidad: 1 }],
        { transaction: true }
    );

    assert.equal(cart.items.length, 0);
    assert.equal(cart.estado, 'COMPLETADO');
    assert.equal(cart.revision, 1);
});

test('reintenta un cambio concurrente y conserva las líneas guardadas desde otro dispositivo', async (t) => {
    const firstRead = {
        _id: new mongoose.Types.ObjectId(lineId),
        usuario: new mongoose.Types.ObjectId(userId),
        items: [],
        estado: 'VACIO',
        revision: 0,
    };
    const concurrentRead = {
        ...firstRead,
        items: [
            {
                _id: new mongoose.Types.ObjectId(lineId),
                producto: new mongoose.Types.ObjectId(productId),
                cantidad: 2,
            },
        ],
        estado: 'ACTIVO',
        revision: 1,
    };
    const firstProduct = {
        _id: new mongoose.Types.ObjectId(productId),
        nombre: 'Producto ya guardado',
        activo: true,
        stock: 8,
        precioVentaCents: 10000,
        fotos: [],
    };
    const addedProduct = {
        _id: new mongoose.Types.ObjectId(secondProductId),
        nombre: 'Producto nuevo',
        activo: true,
        stock: 8,
        precioVentaCents: 12000,
        fotos: [],
    };
    let reads = 0;
    let writes = 0;
    t.mock.method(repository, 'getOrCreate', async () => (reads++ === 0 ? firstRead : concurrentRead));
    t.mock.method(repository, 'replaceIfRevision', async (_cart, items, estado) => {
        if (writes++ === 0) return null;
        const savedItems = items.map((item, index) => ({
            ...item,
            _id: new mongoose.Types.ObjectId(index === 0 ? lineId : secondLineId),
        }));
        return { ...concurrentRead, items: savedItems, estado, revision: 2 };
    });
    t.mock.method(Product, 'findById', () => ({ populate: async () => addedProduct }));
    t.mock.method(Product, 'find', () => queryResult([firstProduct, addedProduct]));

    const result = await persistentCart.addProduct(userId, secondProductId, 1);

    assert.equal(writes, 2);
    assert.equal(result.cart.length, 2);
    assert.equal(result.cart.find((item) => item.productoId === productId).cantidad, 2);
    assert.equal(result.cart.find((item) => item.productoId === secondProductId).cantidad, 1);
});

test('migra una sola vez el carrito de una sesión anterior y luego carga Atlas', async (t) => {
    let merges = 0;
    let loads = 0;
    const persistedCart = [{ productoId: productId, cantidad: 2 }];
    t.mock.method(persistentCart, 'mergeSessionCart', async (_userId, legacyCart) => {
        merges += 1;
        assert.deepEqual(legacyCart, [{ productoId: secondProductId, cantidad: 1 }]);
        return { cart: persistedCart, revision: 3 };
    });
    t.mock.method(persistentCart, 'load', async () => {
        loads += 1;
        return { cart: persistedCart, revision: 3 };
    });

    const req = {
        session: {
            user: { _id: userId, rol: { nombre: 'Cliente' } },
            cart: [{ productoId: secondProductId, cantidad: 1 }],
            save(callback) {
                callback();
            },
        },
    };

    assert.deepEqual(await cartSession.getCart(req), persistedCart);
    assert.equal(req.session.cartPersisted, true);
    assert.equal(req.session.cartRevision, 3);
    assert.deepEqual(await cartSession.getCart(req), persistedCart);
    assert.equal(merges, 1);
    assert.equal(loads, 1);
});
