'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const Brand = require('../server/model/brands');
const brandService = require('../server/business/brandService');
const categoryService = require('../server/business/categoryService');
const productService = require('../server/business/productService');
const productPageController = require('../server/controller/pages/renderProducts');
const queryStub = require('./helpers/queryStub');

function makeResponse() {
    return {
        render(template, locals) {
            this.template = template;
            this.locals = locals;
            return this;
        },
    };
}

test('el selector de productos consulta todas las marcas activas sin límite de 100', async (t) => {
    const allBrands = Array.from({ length: 105 }, (_, index) => ({
        _id: `brand-${index + 1}`,
        nombre: `Marca ${String(index + 1).padStart(3, '0')}`,
    }));
    allBrands.push({ _id: 'brand-t', nombre: 'Tienda T' });

    const calls = {};
    t.mock.method(Brand, 'find', (filter) => {
        calls.filter = filter;
        return queryStub(allBrands, calls);
    });

    const result = await brandService.listActiveForProductForm();

    assert.deepEqual(calls.filter, { activo: { $ne: false } });
    assert.deepEqual(calls.sort, [[{ nombre: 1, _id: 1 }]]);
    assert.deepEqual(calls.lean, [[]]);
    assert.equal(calls.limit, undefined);
    assert.equal(result.length, 106);
    assert.ok(result.some((brand) => brand.nombre === 'Tienda T'));
});

test('crear y editar producto reciben todas las marcas y editar conserva la marca seleccionada', async (t) => {
    const allBrands = Array.from({ length: 105 }, (_, index) => ({
        _id: `brand-${index + 1}`,
        nombre: `Marca ${String(index + 1).padStart(3, '0')}`,
    }));
    allBrands.push({ _id: 'brand-t', nombre: 'Tienda T' });

    const selectedInactiveBrand = { _id: 'brand-inactive', nombre: 'Marca anterior' };
    const brandList = t.mock.method(brandService, 'listActiveForProductForm', async () => allBrands);
    t.mock.method(categoryService, 'list', async () => ({ items: [] }));
    t.mock.method(productService, 'get', async () => ({
        _id: 'product-1',
        marca: selectedInactiveBrand,
    }));

    const createResponse = makeResponse();
    await productPageController.create_product_form(
        { usuarioActual: {} },
        createResponse,
        (error) => assert.ifError(error)
    );

    assert.equal(createResponse.template, 'admin/products/create_producto');
    assert.equal(createResponse.locals.marcas.length, 106);
    assert.ok(createResponse.locals.marcas.some((brand) => brand.nombre === 'Tienda T'));

    const updateResponse = makeResponse();
    await productPageController.update_products(
        { params: { id: 'product-1' }, usuarioActual: {} },
        updateResponse,
        (error) => assert.ifError(error)
    );

    assert.equal(updateResponse.template, 'admin/products/update_products');
    assert.equal(updateResponse.locals.marcas.length, 107);
    assert.ok(updateResponse.locals.marcas.some((brand) => brand.nombre === 'Tienda T'));
    assert.ok(updateResponse.locals.marcas.some((brand) => brand._id === selectedInactiveBrand._id));
    assert.equal(brandList.mock.callCount(), 2);
});

test('la lista pública conserva su límite anterior de 100 marcas', async (t) => {
    const calls = {};
    t.mock.method(Brand, 'find', (filter) => {
        calls.filter = filter;
        return queryStub([], calls);
    });

    await brandService.publicList();

    assert.deepEqual(calls.filter, { activo: { $ne: false } });
    assert.deepEqual(calls.sort, [[{ nombre: 1, _id: 1 }]]);
    assert.deepEqual(calls.limit, [[100]]);
    assert.deepEqual(calls.lean, [[]]);
});
