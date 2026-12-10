'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const groupProductsByCategory = require('../server/pages/homeProductGroups');

const root = path.join(__dirname, '..');
const homeController = fs.readFileSync(
    path.join(root, 'server/controller/pages/renderHomeRoutes.js'),
    'utf8'
);
const homeView = fs.readFileSync(path.join(root, 'views/client/home/index.ejs'), 'utf8');

function product(id, categoryName) {
    return {
        _id: id,
        categoria: categoryName ? { nombre: categoryName } : null,
    };
}

test('agrupa los productos de la página por categoría y conserva su orden interno', () => {
    const products = [
        product('1', 'Lácteos'),
        product('2', 'Aseo'),
        product('3', 'Lácteos'),
        product('4'),
    ];
    const originalOrder = products.map((item) => item._id);

    const groups = groupProductsByCategory(products);

    assert.deepEqual(
        groups.map((group) => group.nombre),
        ['Aseo', 'Lácteos', 'Sin categoría']
    );
    assert.deepEqual(
        groups.map((group) => group.productos.map((item) => item._id)),
        [['2'], ['1', '3'], ['4']]
    );
    assert.deepEqual(products.map((item) => item._id), originalOrder);
    assert.strictEqual(groups[1].productos[0], products[0]);
});

test('devuelve una lista vacía cuando no hay productos o la entrada no es una lista', () => {
    assert.deepEqual(groupProductsByCategory([]), []);
    assert.deepEqual(groupProductsByCategory(null), []);
    assert.deepEqual(groupProductsByCategory(undefined), []);
});

test('la página principal conserva la consulta y la paginación originales', () => {
    assert.match(
        homeController,
        /catalog\.listPublic\(\{\s*page:\s*req\.query\.page,\s*limit:\s*catalogPagination\.PRODUCTS_PER_PAGE,\s*\}\)/
    );
    assert.match(
        homeController,
        /catalogPagination\.buildPagination\(req, data\.pagination\)/
    );
    assert.match(
        homeController,
        /productosPorCategoria:\s*groupProductsByCategory\(data\.productos\)/
    );
});

test('la vista agrupa tarjetas por categoría y mantiene una sola paginación', () => {
    assert.ok(homeView.includes('productosPorCategoria.forEach(grupo =>'));
    assert.ok(homeView.includes('grupo.productos.forEach(p =>'));
    assert.ok(homeView.includes("include('../../include/card', { p })"));

    const paginationIncludeCount = homeView.split('../../include/_pagination').length - 1;
    assert.equal(paginationIncludeCount, 1);
});
