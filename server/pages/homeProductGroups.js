function compareCategories(first, second) {
    return first.nombre.localeCompare(second.nombre, 'es', {
        sensitivity: 'base',
    });
}

function groupProductsByCategory(products = []) {
    if (!Array.isArray(products)) return [];

    const groups = new Map();

    for (const product of products) {
        const rawCategoryName = product?.categoria?.nombre;
        const categoryName =
            typeof rawCategoryName === 'string' && rawCategoryName.trim()
                ? rawCategoryName.trim()
                : 'Sin categoría';

        if (!groups.has(categoryName)) {
            groups.set(categoryName, []);
        }
        groups.get(categoryName).push(product);
    }

    return [...groups.entries()]
        .map(([nombre, productos]) => ({ nombre, productos }))
        .sort(compareCategories);
}

module.exports = groupProductsByCategory;
