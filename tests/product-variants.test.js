'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const variants = require('../server/business/productVariants');
const commerce = require('../server/business/commerceService');
const Product = require('../server/model/product');
const storeSettings = require('../server/business/storeSettingsService');

const productId = '507f1f77bcf86cd799439011';
const firstVariantId = '507f1f77bcf86cd799439012';
const secondVariantId = '507f1f77bcf86cd799439013';

function configuration() {
    return {
        atributos: [
            { nombre: 'Sabor', opciones: ['Queso', 'Pollo'] },
            { nombre: 'Tamaño', opciones: ['Personal'] },
        ],
        variantes: [
            {
                opciones: [
                    { atributo: 'Sabor', valor: 'Queso' },
                    { atributo: 'Tamaño', valor: 'Personal' },
                ],
                sku: 'DED-QUESO',
                precioVenta: '9000',
                disponible: true,
                activo: true,
            },
            {
                opciones: [
                    { atributo: 'Sabor', valor: 'Pollo' },
                    { atributo: 'Tamaño', valor: 'Personal' },
                ],
                sku: 'DED-POLLO',
                precioCosto: '5000',
                disponible: false,
                activo: true,
            },
        ],
    };
}

test('las variantes se normalizan a centavos y preservan el ID al editar la misma combinación', () => {
    const config = configuration();
    const current = {
        variantes: [
            {
                _id: new mongoose.Types.ObjectId(firstVariantId),
                opciones: [
                    { atributo: 'Sabor', valor: 'Queso' },
                    { atributo: 'Tamaño', valor: 'Personal' },
                ],
            },
        ],
    };
    const result = variants.normalizeConfiguration(
        { variantesActivas: true, variantesConfig: JSON.stringify(config) },
        current,
        { precioVentaCents: 1000000, precioCostoCents: 400000 }
    );

    assert.equal(result.variantesActivas, true);
    assert.equal(result.atributos.length, 2);
    assert.equal(result.variantes.length, 2);
    assert.equal(String(result.variantes[0]._id), firstVariantId);
    assert.equal(result.variantes[0].precioVentaCents, 900000);
    assert.equal(result.variantes[1].precioVentaCents, undefined);
    assert.equal(result.variantes[1].precioCostoCents, 500000);
    assert.equal(result.variantes[1].disponible, false);
});

test('la configuración rechaza combinaciones incompletas, opciones duplicadas y precios bajo costo', () => {
    const base = configuration();
    const incomplete = { ...base, variantes: base.variantes.slice(0, 1) };
    assert.throws(
        () =>
            variants.normalizeConfiguration(
                { variantesActivas: true, variantesConfig: incomplete },
                {},
                { precioVentaCents: 1000000, precioCostoCents: 500000 }
            ),
        /Genera todas las combinaciones/
    );

    const duplicate = configuration();
    duplicate.atributos[0].opciones = ['Queso', 'queso'];
    assert.throws(
        () =>
            variants.normalizeConfiguration(
                { variantesActivas: true, variantesConfig: duplicate },
                {},
                { precioVentaCents: 1000000, precioCostoCents: 500000 }
            ),
        /opciones repetidas/
    );

    const belowCost = configuration();
    belowCost.variantes[0].precioVenta = '4000';
    assert.throws(
        () =>
            variants.normalizeConfiguration(
                { variantesActivas: true, variantesConfig: belowCost },
                {},
                { precioVentaCents: 1000000, precioCostoCents: 500000 }
            ),
        /no puede ser menor/
    );
});

test('el checkout usa precio y atributos de la variante y suma el stock compartido', async (t) => {
    const firstVariant = new mongoose.Types.ObjectId(firstVariantId);
    const secondVariant = new mongoose.Types.ObjectId(secondVariantId);
    const product = {
        _id: new mongoose.Types.ObjectId(productId),
        nombre: 'Dedito personal',
        stock: 3,
        precioVentaCents: 10000,
        precioCostoCents: 4000,
        variantesActivas: true,
        variantes: [
            {
                _id: firstVariant,
                nombre: 'Sabor: Queso · Tamaño: Personal',
                opciones: [
                    { atributo: 'Sabor', valor: 'Queso' },
                    { atributo: 'Tamaño', valor: 'Personal' },
                ],
                precioVentaCents: 9000,
                precioCostoCents: 4500,
                activo: true,
                disponible: true,
            },
            {
                _id: secondVariant,
                nombre: 'Sabor: Pollo · Tamaño: Personal',
                opciones: [
                    { atributo: 'Sabor', valor: 'Pollo' },
                    { atributo: 'Tamaño', valor: 'Personal' },
                ],
                precioVentaCents: 11000,
                activo: true,
                disponible: true,
            },
        ],
    };

    t.mock.method(storeSettings, 'getShippingPolicy', async () => ({
        shippingPriceCents: 5000,
        freeShippingFromCents: 30000,
    }));
    t.mock.method(Product, 'find', () => ({
        select() {
            return this;
        },
        session() {
            return this;
        },
        lean() {
            return Promise.resolve([product]);
        },
    }));

    const quote = await commerce.quote([
        { productoId: productId, varianteId: firstVariantId, cantidad: 1 },
        { productoId: productId, varianteId: secondVariantId, cantidad: 2 },
    ]);

    assert.equal(quote.productos[0].precioUnitarioCents, 9000);
    assert.equal(quote.productos[0].precioCostoUnitarioCents, 4500);
    assert.equal(quote.productos[0].varianteNombre, 'Sabor: Queso · Tamaño: Personal');
    assert.deepEqual(quote.productos[0].opciones, [
        { atributo: 'Sabor', valor: 'Queso' },
        { atributo: 'Tamaño', valor: 'Personal' },
    ]);
    assert.equal(quote.productos[1].precioUnitarioCents, 11000);
    assert.equal(quote.subtotalCents, 31000);
});

test('el carrito admite líneas por variante y rechaza IDs repetidos o variantes inactivas', () => {
    const normalized = commerce.normalizedCart([
        { productoId: productId, varianteId: firstVariantId, cantidad: 1 },
        { productoId: productId, varianteId: secondVariantId, cantidad: 2 },
    ]);
    assert.equal(normalized.length, 2);

    assert.throws(
        () =>
            commerce.normalizedCart([
                { productoId: productId, varianteId: firstVariantId, cantidad: 1 },
                { productoId: productId, varianteId: firstVariantId, cantidad: 2 },
            ]),
        /Producto o cantidad inválida/
    );

    assert.throws(
        () =>
            variants.resolveVariant(
                {
                    variantesActivas: true,
                    variantes: [{ _id: firstVariantId, activo: false, disponible: true }],
                },
                firstVariantId
            ),
        /no está disponible/
    );
});
