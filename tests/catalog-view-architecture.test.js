const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const groupProductsByCategory = require('../server/pages/homeProductGroups');

const directCatalogViews = [
    '../server/controller/pages/renderHomeRoutes.js',
    '../server/controller/pages/renderClothes.js',
    '../server/controller/pages/renderPromotions.js',
    '../server/controller/pages/renderSEO.js',
];

test('las vistas públicas de catálogo no llaman por HTTP a la propia API', () => {
    for (const relativePath of directCatalogViews) {
        const filename = path.join(__dirname, relativePath);
        const source = fs.readFileSync(filename, 'utf8');
        assert.doesNotMatch(source, /require\(['"]axios['"]\)/, filename);
        assert.doesNotMatch(source, /\/api\/productos\/catalogo/, filename);
    }
});

test('el controlador y las vistas comparten el servicio de catálogo', () => {
    const controller = fs.readFileSync(path.join(__dirname, '../server/controller/productController.js'), 'utf8');
    const pageController = fs.readFileSync(
        path.join(__dirname, '../server/controller/pages/renderHomeRoutes.js'),
        'utf8'
    );
    assert.match(controller, /require\('\.\.\/business\/catalogService'\)/);
    assert.match(pageController, /require\('\.\.\/\.\.\/business\/catalogService'\)/);
});

function product(id, categoryName) {
    const categoria = categoryName ? { nombre: categoryName } : null;
    return { _id: id, categoria };
}

test('agrupa los productos de inicio por categoría y conserva su orden interno', () => {
    const products = [
        product('1', 'Lácteos'),
        product('2', 'Aseo'),
        product('3', 'Lácteos'),
        product('4'),
    ];
    const groups = groupProductsByCategory(products);

    assert.deepEqual(groups.map((group) => group.nombre), ['Aseo', 'Lácteos', 'Sin categoría']);
    assert.deepEqual(
        groups.map((group) => group.productos.map((item) => item._id)),
        [['2'], ['1', '3'], ['4']]
    );
    assert.deepEqual(products.map((item) => item._id), ['1', '2', '3', '4']);
});

test('el agrupador devuelve una lista vacía sin productos', () => {
    assert.deepEqual(groupProductsByCategory([]), []);
    assert.deepEqual(groupProductsByCategory(null), []);
});

test('la página principal conserva la consulta y paginación existentes', () => {
    const pageController = fs.readFileSync(
        path.join(__dirname, '../server/controller/pages/renderHomeRoutes.js'),
        'utf8'
    );
    assert.match(pageController, /catalog\.listPublic\(/);
    assert.match(pageController, /page: req\.query\.page/);
    assert.match(pageController, /limit: catalogPagination\.PRODUCTS_PER_PAGE/);
    assert.match(pageController, /catalogPagination\.buildPagination\(req, data\.pagination\)/);
});

test('la vista de inicio agrupa las tarjetas y conserva una sola paginación', () => {
    const homeView = fs.readFileSync(path.join(__dirname, '../views/client/home/index.ejs'), 'utf8');
    assert.match(homeView, /productosPorCategoria\.forEach\(grupo =>/);
    assert.match(homeView, /grupo\.productos\.forEach\(p =>/);
    assert.match(homeView, /include\('\.\.\/\.\.\/include\/card', \{ p \}\)/);

    const paginationCount = homeView.split("include('../../include/_pagination'").length - 1;
    assert.equal(paginationCount, 1);
});
