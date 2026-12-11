'use strict';

const indexes = [['shoppingcarts', { usuario: 1 }, { unique: true, name: 'usuario_1' }]];

async function up({ db }) {
    for (const [collectionName, keys, options] of indexes) {
        await db.collection(collectionName).createIndex(keys, options);
    }
}

module.exports = {
    id: '202612110001-shopping-cart-per-user',
    description: 'Crea el índice único para asociar un carrito con cada usuario.',
    indexes,
    up,
};
