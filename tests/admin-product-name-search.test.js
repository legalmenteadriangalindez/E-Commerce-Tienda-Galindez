'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const Product = require('../server/model/product');
const products = require('../server/business/productService');
const pageController = require('../server/controller/pages/renderProducts');
const productController = require('../server/controller/productController');
const auth = require('../server/middleware/auth');
const { PERMISSIONS: P } = require('../server/config/permissions');
const queryStub = require('./helpers/queryStub');

const viewPath = path.join(__dirname, '..', 'views/admin/products/read_products.ejs');
const routePath = path.join(__dirname, '..', 'server/routes/admin/catalog.routes.js');
const view = fs.readFileSync(viewPath, 'utf8');
const route = fs.readFileSync(routePath, 'utf8');

test(
    'la búsqueda administrativa encuentra coincidencias parciales literales sin filtrar disponibilidad',
    async (t) => {
        const calls = {};

        t.mock.method(Product, 'countDocuments', async (filter) => {
            calls.countFilter = filter;
            return 21;
        });
        t.mock.method(Product, 'find', (filter) => {
            calls.findFilter = filter;
            return queryStub([{ _id: 'producto-1', nombre: 'C++ Cola 1.5L' }], calls);
        });

        const result = await products.searchByName({ search: 'c++', page: '2', limit: 10 });
        const expectedFilter = { nombre: { $regex: 'c\\+\\+', $options: 'i' } };

        assert.deepEqual(calls.countFilter, expectedFilter);
        assert.deepEqual(calls.findFilter, expectedFilter);
        assert.deepEqual(calls.sort, [[{ fechaIngreso: -1, _id: -1 }]]);
        assert.deepEqual(calls.populate, [['marca'], ['categoria'], ['proveedor']]);
        assert.deepEqual(calls.skip, [[10]]);
        assert.deepEqual(calls.limit, [[10]]);
        assert.deepEqual(result.items, [{ _id: 'producto-1', nombre: 'C++ Cola 1.5L' }]);
        assert.equal(result.pagination.totalItems, 21);
        assert.equal(result.pagination.totalPages, 3);
    }
);

test('la búsqueda administrativa exige dos caracteres como mínimo', async () => {
    await assert.rejects(
        products.searchByName({ search: 'a' }),
        (error) => error.status === 400
    );
});

test('la vista administrativa consulta por GET y conserva el término en el formulario', () => {
    assert.ok(view.includes('action="/read-producto" method="GET"'));
    assert.ok(view.includes('name="search"'));
    assert.ok(view.includes("value=\"<%= search || '' %>\""));
});

test('la paginación de resultados conserva el término de búsqueda', async (t) => {
    const mockSearch = t.mock.method(products, 'searchByName', async () => ({
        items: [{ _id: 'producto-1', nombre: 'Coca Cola' }],
        pagination: { page: 2, limit: 10, totalItems: 21, totalPages: 3 },
    }));
    const request = {
        query: { search: 'oca', page: '2' },
        originalUrl: '/read-producto?search=oca&page=2',
        session: {},
    };
    const response = {
        render(template, locals) {
            this.template = template;
            this.locals = locals;
            return this;
        },
    };

    await pageController.read_products(request, response, (error) => assert.ifError(error));

    assert.equal(mockSearch.mock.callCount(), 1);
    assert.equal(mockSearch.mock.calls[0].arguments[0].search, 'oca');
    assert.equal(response.template, 'admin/products/read_products');
    assert.equal(response.locals.search, 'oca');
    assert.match(response.locals.pagination.previousUrl, /search=oca/);
    assert.match(response.locals.pagination.nextUrl, /search=oca/);
});

test('la búsqueda está protegida por el permiso administrativo de lectura de catálogo', () => {
    assert.ok(route.includes("router.get('/read-producto', requirePermission(P.CATALOG_READ)"));
    assert.equal(
        auth.hasPermission({ rol: { nombre: 'Admin', permisos: [] } }, P.CATALOG_READ),
        true
    );

    for (const roleName of ['Cliente', 'dealer']) {
        const usuario = {
            rol: {
                nombre: roleName,
                permisos: [P.ADMIN_ACCESS, P.CATALOG_READ],
            },
        };

        assert.equal(auth.hasPermission(usuario, P.CATALOG_READ), false);
    }
});

test('cambiar disponibilidad conserva la búsqueda y la página actual', async (t) => {
    t.mock.method(products, 'retire', async () => ({ _id: '507f1f77bcf86cd799439011' }));

    const request = {
        params: { id: '507f1f77bcf86cd799439011' },
        body: { page: '3', search: 'cola 1.5' },
        session: {
            save(callback) {
                callback(null);
            },
        },
    };
    const redirects = [];
    const response = {
        redirect(...args) {
            redirects.push(args);
            return this;
        },
    };

    await productController.retireFromPage(request, response, (error) => assert.ifError(error));

    assert.deepEqual(redirects, [[303, '/read-producto?page=3&search=cola+1.5']]);
});

test(
    'la búsqueda parcial encuentra coincidencias al inicio, en medio y al final del nombre',
    {
        skip: process.env.COMMERCE_TEST_MONGO_URI
            ? false
            : 'Ejecuta npm run test:integration.',
    },
    async (t) => {
        const app = await require('./helpers/reviewApp').startReviewApp(
            process.env.COMMERCE_TEST_MONGO_URI
        );
        t.after(() => app.close());

        const fixtures = [
            { nombre: 'Arroz Diana Premium', stock: 8, activo: true },
            { nombre: 'Galletas Cola Mix', stock: 0, activo: false },
            { nombre: 'Paquete 12 Coca', stock: 4, activo: true },
        ];

        await app.Product.insertMany(
            fixtures.map((fixture) => ({
                ...fixture,
                descripcion: 'Producto de prueba para búsqueda parcial',
                fotos: [],
                marca: app.product.marca,
                categoria: app.product.categoria,
                precioCosto: 1000,
                precioVenta: 1500,
            }))
        );

        const [startMatches, middleMatches, endMatches] = await Promise.all([
            products.searchByName({ search: 'Arroz' }),
            products.searchByName({ search: 'Cola' }),
            products.searchByName({ search: 'Coca' }),
        ]);

        assert.ok(startMatches.items.some((product) => product.nombre === 'Arroz Diana Premium'));
        assert.ok(middleMatches.items.some((product) => product.nombre === 'Galletas Cola Mix'));
        assert.ok(endMatches.items.some((product) => product.nombre === 'Paquete 12 Coca'));
    }
);
