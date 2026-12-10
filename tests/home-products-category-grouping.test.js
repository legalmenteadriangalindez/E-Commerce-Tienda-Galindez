'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const groupProductsByCategory = require('../server/pages/homeProductGroups');
const root = path.join(__dirname, '..');

const controllerPath = path.join(root, 'server/controller/pages/renderHomeRoutes.js');
const viewPath = path.join(root, 'views/client/home/index.ejs');

const controller = fs.readFileSync(controllerPath, 'utf8');
const view = fs.readFileSync(viewPath, 'utf8');

function createProduct(id, categoryName) {
    const category = categoryName ? { nombre: categoryName } : null;
    return { _id: id, categoria: category };
}

test('agrupa por categoría y mantiene el orden de los productos', () => {
    const products = [
        createProduct('1', 'Lácteos'),
        createProduct('2', 'Aseo'),
        createProduct('3', 'Lácteos'),
        createProduct('4'),
    ];

    const groups = groupProductsByCategory(products);
    const names = groups.map((group) => group.nombre);
    const ids = groups.map((group) => group.productos.map((item) => item._id));

    assert.deepEqual(names, ['Aseo', 'Lácteos', 'Sin categoría']);
    assert.deepEqual(ids, [['2'], ['1', '3'], ['4']]);
    assert.deepEqual(products.map((item) => item._id), ['1', '2', '3', '4']);
});

test('maneja listas vacías o inválidas', () => {
    assert.deepEqual(groupProductsByCategory([]), []);
    assert.deepEqual(groupProductsByCategory(null), []);
    assert.deepEqual(groupProductsByCategory(undefined), []);
});

test('mantiene intacta la consulta y la paginación de inicio', () => {
    assert.match(controller, /catalog\.listPublic\(/);
    assert.match(controller, /page: req\.query\.page/);
    assert.match(controller, /limit: catalogPagination\.PRODUCTS_PER_PAGE/);
    assert.match(controller, /catalogPagination\.buildPagination\(req, data\.pagination\)/);
});

test('la vista conserva las tarjetas y una sola paginación', () => {
    assert.match(view, /productosPorCategoria\.forEach\(grupo =>/);
    assert.match(view, /grupo\.productos\.forEach\(p =>/);
    assert.match(view, /include\('\.\.\/\.\.\/include\/card', \{ p \}\)/);

    const paginationCount = view.split("include('../../include/_pagination'").length - 1;
    assert.equal(paginationCount, 1);
});
