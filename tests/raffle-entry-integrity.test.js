'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Raffle = require('../server/model/raffle');
const RaffleEntry = require('../server/model/raffleEntry');
const repository = require('../server/business/raffleRepository');
const raffleService = require('../server/business/raffleService');
const raffleController = require('../server/controller/pages/renderRaffle');

const raffleId = '507f1f77bcf86cd799439011';
const userId = '507f1f77bcf86cd799439012';
const orderId = '507f1f77bcf86cd799439013';
const entryId = '507f1f77bcf86cd799439014';

function queryChain(value) {
    return {
        populate() {
            return this;
        },
        sort() {
            return this;
        },
        skip() {
            return this;
        },
        limit() {
            return this;
        },
        select() {
            return this;
        },
        session() {
            return this;
        },
        lean() {
            return Promise.resolve(value);
        },
        then(resolve, reject) {
            return Promise.resolve(value).then(resolve, reject);
        },
    };
}

test('la selección aleatoria excluye las participaciones anuladas', async (t) => {
    let pipeline;
    t.mock.method(RaffleEntry, 'aggregate', (value) => {
        pipeline = value;
        return Promise.resolve([]);
    });

    assert.equal(await repository.pickRandomEntry(raffleId), null);
    assert.deepEqual(pipeline[0], { $match: { raffle: raffleId, estado: { $ne: 'ANULADA' } } });
    assert.deepEqual(pipeline[1], { $sample: { size: 1 } });
});

test('anula una entrada reembolsada de una ronda todavía abierta sin eliminarla', async (t) => {
    const entry = { _id: entryId, raffle: raffleId, order: orderId, estado: 'ACTIVA', ganador: false };
    let roundFilter;
    let roundUpdate;
    let updateFilter;
    let update;
    t.mock.method(RaffleEntry, 'findOne', () => queryChain(entry));
    t.mock.method(Raffle, 'updateOne', async (filter, changes) => {
        roundFilter = filter;
        roundUpdate = changes;
        return { modifiedCount: 1 };
    });
    t.mock.method(RaffleEntry, 'updateOne', async (filter, changes) => {
        updateFilter = filter;
        update = changes;
        return { modifiedCount: 1 };
    });

    assert.equal(await repository.annulEntryForRefund(orderId, 'Reembolso confirmado'), true);
    assert.deepEqual(roundFilter, { _id: raffleId, estadoRonda: 'ACTIVA' });
    assert.deepEqual(roundUpdate, { $inc: { revisionEntradas: 1 } });
    assert.deepEqual(updateFilter, { _id: entryId, ganador: { $ne: true }, estado: { $ne: 'ANULADA' } });
    assert.equal(update.$set.estado, 'ANULADA');
    assert.equal(update.$set.motivoAnulacion, 'Reembolso confirmado');
    assert.ok(update.$set.anuladaEn instanceof Date);
});

test('no modifica una entrada ganadora', async (t) => {
    const winner = { _id: entryId, raffle: raffleId, order: orderId, estado: 'ACTIVA', ganador: true };
    let roundLookups = 0;
    let writes = 0;
    t.mock.method(RaffleEntry, 'findOne', () => queryChain(winner));
    t.mock.method(Raffle, 'updateOne', async () => {
        roundLookups += 1;
        return { modifiedCount: 0 };
    });

    assert.equal(await repository.annulEntryForRefund(orderId, 'Reembolso confirmado'), false);
    assert.equal(roundLookups, 0);
    assert.equal(writes, 0);
});

test('no anula una entrada cuando su ronda ya finalizó', async (t) => {
    const entry = { _id: entryId, raffle: raffleId, order: orderId, estado: 'ACTIVA', ganador: false };
    let entryWrites = 0;
    t.mock.method(RaffleEntry, 'findOne', () => queryChain(entry));
    t.mock.method(Raffle, 'updateOne', async (filter) => {
        assert.deepEqual(filter, { _id: raffleId, estadoRonda: 'ACTIVA' });
        return { modifiedCount: 0 };
    });
    t.mock.method(RaffleEntry, 'updateOne', async () => {
        entryWrites += 1;
        return { modifiedCount: 1 };
    });

    assert.equal(await repository.annulEntryForRefund(orderId, 'Reembolso confirmado'), false);
    assert.equal(entryWrites, 0);
});

test('la consulta de cliente filtra por propietario y pagina el historial', async (t) => {
    const calls = { filter: null, selected: '', populated: [], skip: 0, limit: 0 };
    t.mock.method(RaffleEntry, 'find', (filter) => {
        calls.filter = filter;
        return {
            select(projection) {
                calls.selected = projection;
                return this;
            },
            populate(path, projection) {
                calls.populated.push({ path, projection });
                return this;
            },
            sort() {
                return this;
            },
            skip(value) {
                calls.skip = value;
                return this;
            },
            limit(value) {
                calls.limit = value;
                return this;
            },
            lean() {
                return Promise.resolve([]);
            },
        };
    });

    assert.deepEqual(await repository.entriesForUser(userId, null, 3, 25), []);
    assert.deepEqual(calls.filter, { usuario: userId });
    assert.match(calls.selected, /estado/);
    assert.equal(calls.skip, 50);
    assert.equal(calls.limit, 25);
    assert.match(calls.populated.find((item) => item.path === 'raffle').projection, /imagenUrl/);
});

test('la página del sorteo muestra el historial del cliente aunque no haya ronda activa', async (t) => {
    let requestedEntries;
    let rendered;
    t.mock.method(raffleService, 'publicConfig', async () => null);
    t.mock.method(raffleService, 'countEntriesForUser', async (receivedUserId) => {
        assert.equal(receivedUserId, userId);
        return 53;
    });
    t.mock.method(raffleService, 'entriesForUser', async (...args) => {
        requestedEntries = args;
        return [{ numero: 51 }];
    });
    const req = { usuarioActual: { _id: userId }, session: {}, query: { page: '3' } };
    const res = {
        render(view, data) {
            rendered = { view, data };
            return 'rendered';
        },
    };

    assert.equal(await raffleController.publicIndex(req, res, assert.fail), 'rendered');
    assert.deepEqual(requestedEntries, [userId, null, 3, 25]);
    assert.equal(rendered.view, 'client/raffle/index');
    assert.equal(rendered.data.raffle, null);
    assert.equal(rendered.data.entryTotal, 53);
    assert.equal(rendered.data.entryPage, 3);
    assert.equal(rendered.data.entryPages, 3);
    assert.deepEqual(rendered.data.entries, [{ numero: 51 }]);
});

test('la página pública no consulta participaciones privadas sin usuario autenticado', async (t) => {
    let userEntryQueries = 0;
    let rendered;
    t.mock.method(raffleService, 'publicConfig', async () => null);
    t.mock.method(raffleService, 'countEntriesForUser', async () => {
        userEntryQueries += 1;
        return 0;
    });
    t.mock.method(raffleService, 'entriesForUser', async () => {
        userEntryQueries += 1;
        return [];
    });
    const req = { session: {}, query: {} };
    const res = { render(_view, data) { rendered = data; } };

    await raffleController.publicIndex(req, res, assert.fail);

    assert.equal(userEntryQueries, 0);
    assert.equal(rendered.entryTotal, 0);
    assert.deepEqual(rendered.entries, []);
});
