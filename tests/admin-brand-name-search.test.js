'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const Brand = require('../server/model/brands');
const brands = require('../server/business/brandService');
const pageController = require('../server/controller/pages/renderBrands');
const auth = require('../server/middleware/auth');
const { PERMISSIONS: P } = require('../server/config/permissions');
const queryStub = require('./helpers/queryStub');

const viewPath = path.join(__dirname, '..', 'views/admin/brands/read_brands.ejs');
const routePath = path.join(__dirname, '..', 'server/routes/admin/catalog.routes.js');
const view = fs.readFileSync(viewPath, 'utf8');
const route = fs.readFileSync(routePath, 'utf8');
const productControllerPath = path.join(__dirname, '..', 'server/controller/pages/renderProducts.js');
const productController = fs.readFileSync(productControllerPath, 'utf8');

test('la búsqueda administrativa de marcas encuentra coincidencias parciales literales', async (t) => {
    const calls = {};

    t.mock.method(Brand, 'countDocuments', async (filter) => {
        calls.countFilter = filter;
        return 21;
    });
    t.mock.method(Brand, 'find', (filter) => {
        calls.findFilter = filter;
        return queryStub([{ _id: 'marca-1', nombre: 'C++ Market' }], calls);
    });

    const result = await brands.searchByName({ search: 'c++', page: '2', limit: 10 });
    const expectedFilter = { nombre: { $regex: 'c\\+\\+', $options: 'i' } };

    assert.deepEqual(calls.countFilter, expectedFilter);
    assert.deepEqual(calls.findFilter, expectedFilter);
    assert.deepEqual(calls.sort, [[{ nombre: 1, _id: 1 }]]);
    assert.deepEqual(calls.skip, [[10]]);
    assert.deepEqual(calls.limit, [[10]]);
    assert.deepEqual(result.items, [{ _id: 'marca-1', nombre: 'C++ Market' }]);
    assert.equal(result.pagination.totalItems, 21);
    assert.equal(result.pagination.totalPages, 3);

    const matcher = new RegExp(expectedFilter.nombre.$regex, 'i');
    assert.equal(matcher.test('C++ Market'), true);
    assert.equal(matcher.test('Market C++'), true);
    assert.equal(matcher.test('Market Plus'), false);
});

test('la búsqueda de marcas exige dos caracteres como mínimo', async () => {
    await assert.rejects(brands.searchByName({ search: 'a' }), (error) => error.status === 400);
});

test('la vista administrativa consulta por GET y conserva el término de búsqueda', () => {
    assert.ok(view.includes('action="/admin/brands/read-brands" method="GET"'));
    assert.ok(view.includes('name="search"'));
    assert.ok(view.includes('value="<%= search || \'\' %>"'));
});

test('la pantalla de marcas usa búsqueda parcial y mantiene el parámetro en la paginación', async (t) => {
    const mockSearch = t.mock.method(brands, 'searchByName', async () => ({
        items: [{ _id: 'marca-1', nombre: 'Coca Cola' }],
        pagination: { page: 2, limit: 10, totalItems: 21, totalPages: 3 },
    }));
    const request = {
        query: { search: 'oca', page: '2' },
        originalUrl: '/admin/brands/read-brands?search=oca&page=2',
        session: {},
    };
    const response = {
        render(template, locals) {
            this.template = template;
            this.locals = locals;
            return this;
        },
    };

    await pageController.read_brands(request, response, (error) => assert.ifError(error));

    assert.equal(mockSearch.mock.callCount(), 1);
    assert.equal(mockSearch.mock.calls[0].arguments[0].search, 'oca');
    assert.equal(response.template, 'admin/brands/read_brands');
    assert.equal(response.locals.search, 'oca');
    assert.match(response.locals.pagination.previousUrl, /search=oca/);
    assert.match(response.locals.pagination.nextUrl, /search=oca/);
});

test('la ruta de marcas conserva la protección administrativa de lectura del catálogo', () => {
    assert.ok(route.includes("router.get('/admin/brands/read-brands', requirePermission(P.CATALOG_READ)"));
    assert.equal(auth.hasPermission({ rol: { nombre: 'Admin', permisos: [] } }, P.CATALOG_READ), true);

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

test('desactivar y reactivar una marca conserva la página y el término de búsqueda', async (t) => {
    const retireMock = t.mock.method(brands, 'retire', async () => ({ _id: '507f1f77bcf86cd799439011' }));
    const reactivateMock = t.mock.method(brands, 'reactivate', async () => ({ _id: '507f1f77bcf86cd799439011' }));
    const request = {
        params: { id: '507f1f77bcf86cd799439011' },
        body: { page: '3', search: 'coca cola' },
    };
    const redirects = [];
    const response = {
        redirect(...args) {
            redirects.push(args);
            return this;
        },
    };

    await pageController.retire_brand(request, response, (error) => assert.ifError(error));
    await pageController.reactivate_brand(request, response, (error) => assert.ifError(error));

    assert.equal(retireMock.mock.callCount(), 1);
    assert.equal(reactivateMock.mock.callCount(), 1);
    assert.deepEqual(redirects, [
        [303, '/admin/brands/read-brands?page=3&search=coca+cola'],
        [303, '/admin/brands/read-brands?page=3&search=coca+cola'],
    ]);
});

test(
    'la búsqueda parcial de marcas encuentra coincidencias al inicio, en medio y al final e incluye marcas inactivas',
    {
        skip: process.env.COMMERCE_TEST_MONGO_URI ? false : 'Ejecuta npm run test:integration.',
    },
    async (t) => {
        const app = await require('./helpers/reviewApp').startReviewApp(process.env.COMMERCE_TEST_MONGO_URI);
        t.after(() => app.close());

        const fixtures = [
            { nombre: 'Arroz Diana Premium', activo: true },
            { nombre: 'Galletas Cola Mix', activo: false },
            { nombre: 'Paquete 12 Coca', activo: true },
        ];

        await Brand.insertMany(fixtures);

        const [startMatches, middleMatches, endMatches] = await Promise.all([
            brands.searchByName({ search: 'Arroz' }),
            brands.searchByName({ search: 'Cola' }),
            brands.searchByName({ search: 'Coca' }),
        ]);

        assert.ok(startMatches.items.some((brand) => brand.nombre === 'Arroz Diana Premium'));
        assert.ok(middleMatches.items.some((brand) => brand.nombre === 'Galletas Cola Mix'));
        assert.ok(endMatches.items.some((brand) => brand.nombre === 'Paquete 12 Coca'));
    }
);


test('los formularios de crear y editar producto usan la lista completa de marcas activas', () => {
    assert.ok(productController.includes('brands.listActiveForProductForm()'));
    assert.ok(productController.includes('await options(req.usuarioActual)'));
    assert.ok(productController.includes('options(req.usuarioActual, producto)'));
});

test('el servicio del selector devuelve más de 100 marcas sin aplicar un límite', async (t) => {
    const allBrands = Array.from({ length: 105 }, (_, index) => ({
        _id: `brand-${index + 1}`,
        nombre: `Marca ${String(index + 1).padStart(3, '0')}`,
    }));
    allBrands.push({ _id: 'brand-t', nombre: 'Tienda T' });

    const calls = {};
    t.mock.method(Brand, 'find', (filter) => {
        calls.findFilter = filter;
        return queryStub(allBrands, calls);
    });

    const result = await brands.listActiveForProductForm();

    assert.deepEqual(calls.findFilter, { activo: { $ne: false } });
    assert.deepEqual(calls.sort, [[{ nombre: 1, _id: 1 }]]);
    assert.deepEqual(calls.lean, [[]]);
    assert.equal(calls.limit, undefined);
    assert.equal(result.length, 106);
    assert.ok(result.some((brand) => brand.nombre === 'Tienda T'));
});

test('la lista pública mantiene su límite original de 100 marcas', async (t) => {
    const calls = {};
    t.mock.method(Brand, 'find', (filter) => {
        calls.findFilter = filter;
        return queryStub([], calls);
    });

    await brands.publicList();

    assert.deepEqual(calls.findFilter, { activo: { $ne: false } });
    assert.deepEqual(calls.sort, [[{ nombre: 1, _id: 1 }]]);
    assert.deepEqual(calls.limit, [[100]]);
    assert.deepEqual(calls.lean, [[]]);
});
