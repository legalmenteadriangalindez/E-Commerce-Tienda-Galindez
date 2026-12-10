'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const products = require('../server/business/productService');
const productController = require('../server/controller/productController');

const productId = '507f1f77bcf86cd799439011';
const productListView = fs.readFileSync(
    path.join(__dirname, '..', 'views/admin/products/read_products.ejs'),
    'utf8'
);

async function submitAvailabilityChange(actionName, page) {
    const req = {
        params: { id: productId },
        body: page === undefined ? {} : { page },
        session: {
            save(callback) {
                callback(null);
            },
        },
    };
    const redirects = [];
    const res = {
        redirect(...args) {
            redirects.push(args);
            return this;
        },
    };
    let forwardedError;

    await productController[`${actionName}FromPage`](req, res, (error) => {
        forwardedError = error;
    });

    assert.equal(forwardedError, undefined);
    return { req, redirects };
}

test('retirar un producto conserva la página actual del listado', async (t) => {
    const retire = t.mock.method(products, 'retire', async () => ({ _id: productId }));

    const { req, redirects } = await submitAvailabilityChange('retire', '4');

    assert.equal(retire.mock.callCount(), 1);
    assert.equal(
        req.session.catalogNotice,
        'Producto retirado de la venta. Su historial y existencias se conservaron.'
    );
    assert.deepEqual(redirects, [[303, '/read-producto?page=4']]);
});

test('reactivar un producto conserva la página actual del listado', async (t) => {
    const reactivate = t.mock.method(products, 'reactivate', async () => ({ _id: productId }));

    const { req, redirects } = await submitAvailabilityChange('reactivate', '7');

    assert.equal(reactivate.mock.callCount(), 1);
    assert.equal(req.session.catalogNotice, 'Producto reactivado y disponible para el catálogo.');
    assert.deepEqual(redirects, [[303, '/read-producto?page=7']]);
});

test('un error al cambiar disponibilidad también regresa a la misma página', async (t) => {
    const error = Object.assign(new Error('No se pudo reactivar.'), { expose: true });
    t.mock.method(products, 'reactivate', async () => {
        throw error;
    });

    const { req, redirects } = await submitAvailabilityChange('reactivate', '3');

    assert.equal(req.session.catalogError, 'No se pudo reactivar.');
    assert.deepEqual(redirects, [[303, '/read-producto?page=3']]);
});

test('una página inválida no se usa como destino de redirección', async (t) => {
    t.mock.method(products, 'retire', async () => ({ _id: productId }));

    for (const page of ['0', '-2', '2abc', 'https://example.com']) {
        const { redirects } = await submitAvailabilityChange('retire', page);
        assert.deepEqual(redirects, [[303, '/read-producto']]);
    }
});

test('los formularios de desactivar y reactivar envían la página visible', () => {
    const reactivateForm = productListView.match(
        /<form action="\/reactivar-producto\/<%= product\._id %>" method="POST">([\s\S]*?)<\/form>/
    );
    const retireForm = productListView.match(
        /<form action="\/retirar-producto\/<%= product\._id %>" method="POST">([\s\S]*?)<\/form>/
    );

    assert.ok(reactivateForm, 'Debe existir el formulario para reactivar productos.');
    assert.ok(retireForm, 'Debe existir el formulario para desactivar productos.');
    assert.match(reactivateForm[1], /name="page" value="<%= pagination\.currentPage %>"/);
    assert.match(retireForm[1], /name="page" value="<%= pagination\.currentPage %>"/);
});
