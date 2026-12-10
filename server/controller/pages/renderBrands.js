const { wrap } = require('../../http/handlers');
const pagination = require('../../services/catalogPagination');
const brands = require('../../business/brandService');
const catalog = require('../../business/catalogService');
const catalogPagination = pagination;
const adminPagination = require('../../services/adminPagination');
exports.brands = wrap(async (req, res) => {
    const result = await brands.publicPage({ page: req.query.page, limit: 10 });
    return res.render('client/brands/brands', {
        brands: result.items,
        pagination: pagination.buildPagination(req, result.pagination),
    });
});
exports.create_brand_form = (req, res) => res.render('admin/brands/create_marca');
exports.create_brand = wrap(async (req, res) => {
    await brands.create(req.body, req.file);
    res.redirect(303, '/admin/brands/read-brands');
});
exports.update_brand = wrap(async (req, res) =>
    res.render('admin/brands/update_brands', { brand: await brands.get(req.query.id) })
);
exports.update_brand_data = wrap(async (req, res) => {
    await brands.update(req.params.id, req.body, req.file);
    res.redirect(303, '/admin/brands/read-brands');
});
function brandListPath(pageValue, searchValue) {
    const query = new URLSearchParams();
    const pageText = String(pageValue ?? '');

    if (/^\d+$/.test(pageText)) {
        const requestedPage = Number(pageText);
        if (Number.isSafeInteger(requestedPage) && requestedPage > 0) {
            const { page } = adminPagination.requested({ page: requestedPage });
            query.set('page', String(page));
        }
    }

    const search = typeof searchValue === 'string' ? searchValue.trim().slice(0, 100) : '';
    if (search.length >= 2) query.set('search', search);

    const suffix = query.toString();
    return suffix ? '/admin/brands/read-brands?' + suffix : '/admin/brands/read-brands';
}

exports.retire_brand = wrap(async (req, res) => {
    await brands.retire(req.params.id);
    res.redirect(303, brandListPath(req.body?.page, req.body?.search));
});

exports.reactivate_brand = wrap(async (req, res) => {
    await brands.reactivate(req.params.id);
    res.redirect(303, brandListPath(req.body?.page, req.body?.search));
});

exports.read_brands = wrap(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const searchMessage = search.length === 1 ? 'Ingresa al menos 2 caracteres para buscar.' : '';
    let result;

    if (search.length >= 2) {
        result = await brands.searchByName({ search, page: req.query.page, limit: 10 });
    } else if (search) {
        result = { items: [], pagination: { page: 1, limit: 10, totalItems: 0, totalPages: 0 } };
    } else {
        result = await brands.list({ page: req.query.page, limit: 10 });
    }

    res.render('admin/brands/read_brands', {
        brands: result.items,
        pagination: pagination.buildPagination(req, result.pagination),
        search,
        searchMessage,
    });
});
exports.Productbrands = async (req, res) => {
    try {
        const data = await catalog.listPublic({
            page: req.query.page,
            limit: catalogPagination.PRODUCTS_PER_PAGE,
            brand: req.params.marca,
        });

        return res.render('client/products/Product_brands', {
            products: data.productos,
            marca: req.params.marca,
            pagination: catalogPagination.buildPagination(req, data.pagination),
        });
    } catch (error) {
        console.error('Error cargando productos de la marca:', error.response?.data || error.message);
        return res.status(502).send('No se pudieron cargar los productos de la marca');
    }
};
