'use strict';

function groupProductsByCategory(products = []) {
    if (!Array.isArray(products)) return [];

    const groups = new Map();

    for (const product of products) {
        const rawCategoryName = product?.categoria?.nombre;
        let categoryName = 'Sin categoría';

        if (typeof rawCategoryName === 'string' && rawCategoryName.trim()) {
            categoryName = rawCategoryName.trim();
        }

        if (!groups.has(categoryName)) groups.set(categoryName, []);
        groups.get(categoryName).push(product);
    }

    return [...groups.entries()]
        .map(([nombre, productos]) => ({ nombre, productos }))
        .sort((left, right) => left.nombre.localeCompare(right.nombre, 'es'));
}

module.exports = groupProductsByCategory;
