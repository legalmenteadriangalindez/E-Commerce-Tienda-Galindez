const products = require('../business/productService');
const catalog = require('../business/catalogService');
const { BusinessError } = require('../business/errors');
const { wrap } = require('../http/handlers');
const { saveSession } = require('../http/session');
const adminPagination = require('../services/adminPagination');
exports.create = wrap(async (req, res) => {
    const product = await products.create(req.body, req.files, req.usuarioActual);
    return req.is('application/json') ? res.status(201).json(product) : res.redirect('/read-producto');
});
exports.update = wrap(async (req, res) => {
    const product = await products.update(req.params.id, req.body, req.files);
    return req.is('application/json') ? res.json(product) : res.redirect('/read-producto');
});
exports.delete = wrap(async (req, res) => {
    await products.remove(req.params.id);
    res.json({ message: 'Producto eliminado correctamente.' });
});
exports.retire = wrap(async (req, res) => {
    const product = await products.retire(req.params.id);
    return res.json({ message: 'Producto retirado de la venta.', product });
});
exports.reactivate = wrap(async (req, res) => {
    const product = await products.reactivate(req.params.id);
    return res.json({ message: 'Producto reactivado.', product });
});
exports.deleteFromPage = async (req, res, next) => {
    try {
        await products.remove(req.params.id);
        req.session.catalogNotice = 'Producto eliminado correctamente.';
    } catch (error) {
        req.session.catalogError = error.expose ? error.message : 'No se pudo eliminar el producto.';
    }
    try {
        await saveSession(req);
        return res.redirect(303, '/read-producto');
    } catch (error) {
        return next(error);
    }
};

function productListPath(pageValue, searchValue) {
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
    return suffix ? `/read-producto?${suffix}` : '/read-producto';
}

async function changeAvailabilityFromPage(req, res, next, action, successMessage, fallbackMessage) {
    try {
        await action(req.params.id);
        req.session.catalogNotice = successMessage;
    } catch (error) {
        req.session.catalogError = error.expose ? error.message : fallbackMessage;
    }
    try {
        await saveSession(req);
        return res.redirect(303, productListPath(req.body?.page, req.body?.search));
    } catch (error) {
        return next(error);
    }
}

exports.retireFromPage = (req, res, next) =>
    changeAvailabilityFromPage(
        req,
        res,
        next,
        products.retire,
        'Producto retirado de la venta. Su historial y existencias se conservaron.',
        'No se pudo retirar el producto de la venta.'
    );

exports.reactivateFromPage = (req, res, next) =>
    changeAvailabilityFromPage(
        req,
        res,
        next,
        products.reactivate,
        'Producto reactivado y disponible para el catálogo.',
        'No se pudo reactivar el producto.'
    );
exports.find = wrap(async (req, res) =>
    res.json(req.query.id ? await products.get(req.query.id) : await products.list(req.query))
);
exports.findOne = wrap(async (req, res) => res.json(await products.get(req.params.id)));
exports.findPublic = wrap(async (req, res) => res.json(await catalog.listAllPublic()));
exports.findPublicPaginated = wrap(async (req, res) => res.json(await catalog.listPublic(req.query)));
exports.searchSuggestions = wrap(async (req, res) => {
    const names = await catalog.searchSuggestions(req.query.search);
    return res.json({ suggestions: names.map((name) => ({ name })) });
});
exports.findPublicOne = wrap(async (req, res) => {
    const product = await catalog.findPublicOne(req.params.id);
    if (!product) throw new BusinessError('Producto no encontrado.', 404);
    res.json(product);
});
exports.findByCategoryRopa = wrap(async (req, res) => res.json(await catalog.listClothes()));
exports.searchApi = wrap(async (req, res) => res.json(await products.search(req.query.search)));
exports.getStockAlerts = wrap(async (req, res) => res.json(await products.stockAlerts(req.query)));
