const test = require('node:test');
const assert = require('node:assert/strict');
const Product = require('../server/model/product');
const Category = require('../server/model/categories');
const Brand = require('../server/model/brands');
const catalog = require('../server/business/catalogService');
const groupProductsByCategory = require('../server/pages/homeProductGroups');

test('el catálogo de inicio ordena por categoría antes de aplicar la paginación', async (t) => {
    const calls = {};

    t.mock.method(Product, 'countDocuments', async () => 5);
    t.mock.method(Product, 'aggregate', (pipeline) => {
        calls.pipeline = pipeline;
        return {
            collation(options) {
                calls.collation = options;
                return this;
            },
            allowDiskUse(enabled) {
                calls.allowDiskUse = enabled;
                return this;
            },
            async exec() {
                return [{ _id: 'producto-de-prueba' }];
            },
        };
    });
    t.mock.method(Product, 'populate', async (products) => products);

    const result = await catalog.listPublic({
        page: 2,
        limit: 2,
        groupByCategory: true,
    });

    const sortIndex = calls.pipeline.findIndex((stage) => stage.$sort);
    const skipIndex = calls.pipeline.findIndex((stage) => stage.$skip !== undefined);
    const limitIndex = calls.pipeline.findIndex((stage) => stage.$limit !== undefined);

    assert.ok(sortIndex >= 0);
    assert.ok(sortIndex < skipIndex);
    assert.ok(skipIndex < limitIndex);
    assert.deepEqual(calls.pipeline[sortIndex].$sort, {
        categorySortName: 1,
        fechaIngreso: -1,
        _id: -1,
    });
    assert.equal(calls.pipeline[skipIndex].$skip, 2);
    assert.equal(calls.pipeline[limitIndex].$limit, 2);
    assert.deepEqual(calls.collation, { locale: 'es' });
    assert.equal(calls.allowDiskUse, true);
    assert.equal(calls.pipeline.at(-1).$project.precioCosto, undefined);
    assert.equal(calls.pipeline.at(-1).$project.proveedor, undefined);
    assert.equal(result.pagination.totalItems, 5);
    assert.equal(result.pagination.totalPages, 3);
    assert.equal(result.pagination.currentPage, undefined);
    assert.equal(result.pagination.limit, 2);
    assert.deepEqual(result.productos, [{ _id: 'producto-de-prueba' }]);
});

test(
    'los productos de una categoría permanecen juntos al cruzar intervalos',
    { skip: process.env.COMMERCE_TEST_MONGO_URI ? false : 'Ejecuta npm run test:integration.' },
    async (t) => {
        const app = await require('./helpers/reviewApp').startReviewApp(process.env.COMMERCE_TEST_MONGO_URI);
        t.after(() => app.close());

        const [brand, aseo, confiteria, ropa] = await Promise.all([
            Brand.create({ nombre: 'Marca para agrupación de categorías' }),
            Category.create({ nombre: 'Aseo' }),
            Category.create({ nombre: 'Confitería y dulcería' }),
            Category.create({ nombre: 'Ropa' }),
        ]);

        const fixtures = [
            { nombre: 'Aseo antiguo', categoria: aseo, timestamp: 1700000001000 },
            { nombre: 'Ropa reciente', categoria: ropa, timestamp: 1700000007000 },
            { nombre: 'Confitería reciente', categoria: confiteria, timestamp: 1700000008000 },
            { nombre: 'Aseo reciente', categoria: aseo, timestamp: 1700000009000 },
            { nombre: 'Ropa antiguo', categoria: ropa, timestamp: 1700000003000 },
            { nombre: 'Confitería antiguo', categoria: confiteria, timestamp: 1700000002000 },
            { nombre: 'Ropa intermedio', categoria: ropa, timestamp: 1700000005000 },
            { nombre: 'Confitería intermedio 1', categoria: confiteria, timestamp: 1700000006000 },
            { nombre: 'Confitería intermedio 2', categoria: confiteria, timestamp: 1700000004000 },
        ];

        const inserted = await Product.insertMany(
            fixtures.map((fixture) => ({
                nombre: fixture.nombre,
                descripcion: 'Producto de prueba para el orden por categoría',
                fotos: [],
                marca: brand._id,
                categoria: fixture.categoria._id,
                precioCosto: 1000,
                precioVenta: 1500,
                stock: 5,
                fechaIngreso: new Date(fixture.timestamp),
            }))
        );

        const categoryNames = new Map([
            [String(aseo._id), aseo.nombre],
            [String(confiteria._id), confiteria.nombre],
            [String(ropa._id), ropa.nombre],
        ]);
        const expected = [...inserted].sort((first, second) => {
            const categoryDifference = categoryNames
                .get(String(first.categoria))
                .localeCompare(categoryNames.get(String(second.categoria)), 'es');
            if (categoryDifference) return categoryDifference;
            return second.fechaIngreso - first.fechaIngreso;
        });

        const pages = await Promise.all(
            [1, 2, 3].map((page) =>
                catalog.listPublic({
                    page,
                    limit: 4,
                    brand: brand.nombre,
                    groupByCategory: true,
                })
            )
        );
        const actual = pages.flatMap((page) => page.productos);
        const headingNames = pages.flatMap((page) =>
            groupProductsByCategory(page.productos).map((group) => group.nombre)
        );
        const consecutiveCategories = headingNames.filter(
            (name, index) => index === 0 || name !== headingNames[index - 1]
        );

        assert.deepEqual(
            actual.map((product) => String(product._id)),
            expected.map((product) => String(product._id))
        );
        assert.deepEqual(consecutiveCategories, ['Aseo', 'Confitería y dulcería', 'Ropa']);
        assert.equal(pages[0].pagination.totalItems, fixtures.length);
        assert.equal(pages[0].pagination.totalPages, 3);
        assert.equal(pages[1].pagination.currentPage, undefined);
        assert.equal(pages[1].pagination.page, 2);
    }
);
