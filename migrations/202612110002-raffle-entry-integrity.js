'use strict';

const indexes = [
    ['raffleentrydbs', { order: 1 }, {}],
    ['raffleentrydbs', { raffle: 1, estado: 1 }, {}],
];

async function up({ db }) {
    for (const [collectionName, keys, options] of indexes) {
        await db.collection(collectionName).createIndex(keys, options);
    }
}

module.exports = {
    id: '202612110002-raffle-entry-integrity',
    description: 'Añade índices para consultar pedidos y participaciones vigentes de forma eficiente.',
    indexes,
    up,
};
