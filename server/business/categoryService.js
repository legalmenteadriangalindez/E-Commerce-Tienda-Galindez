const Category = require('../model/categories');
const Product = require('../model/product');
const cache = require('./categoryCache');
const queryPage = require('./queryPage');
const { BusinessError, validId, parse } = require('./errors');
const { category: schema } = require('../validation/schemas');

async function get(id) {
    const category = await Category.findById(validId(id, 'Categoría')).lean();
    if (!category) throw new BusinessError('Categoría no encontrada.', 404);
    return category;
}
async function create(input) {
    const { nombre } = parse(schema, input);
    if (await Category.exists({ nombre })) throw new BusinessError('La categoría ya existe.', 409);
    const category = await Category.create({ nombre });
    cache.invalidate();
    return category;
}
async function update(id, input) {
    const { nombre } = parse(schema, input);
    const category = await Category.findByIdAndUpdate(
        validId(id, 'Categoría'),
        { $set: { nombre } },
        { returnDocument: 'after', runValidators: true }
    );
    if (!category) throw new BusinessError('Categoría no encontrada.', 404);
    cache.invalidate();
    return category;
}
async function retire(id) {
    const category = await Category.findByIdAndUpdate(
        validId(id, 'Categoría'),
        { $set: { activo: false } },
        { returnDocument: 'after', runValidators: true }
    );
    if (!category) throw new BusinessError('Categoría no encontrada.', 404);
    cache.invalidate();
    return category;
}

async function reactivate(id) {
    const category = await Category.findByIdAndUpdate(
        validId(id, 'Categoría'),
        { $set: { activo: true } },
        { returnDocument: 'after', runValidators: true }
    );
    if (!category) throw new BusinessError('Categoría no encontrada.', 404);
    cache.invalidate();
    return category;
}

module.exports = {
    get, create, update, retire, reactivate,
    list: (query) => queryPage(Category, query),
    publicList: () => Category.find({ activo: { $ne: false } }).sort({ nombre: 1, _id: 1 }).lean(),
};
