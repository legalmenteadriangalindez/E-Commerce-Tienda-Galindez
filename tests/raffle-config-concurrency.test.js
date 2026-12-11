'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const repository = require('../server/business/raffleRepository');
const raffle = require('../server/business/raffleService');

function currentRound() {
    return {
        _id: '507f1f77bcf86cd799439011',
        estadoRonda: 'ACTIVA',
        activo: false,
        montoMinimo: 100000,
        montoMinimoCents: 10000000,
        titulo: 'Sorteo actual',
        descripcion: 'Compra y participa',
        imagenUrl: '',
        siguienteNumero: 1,
    };
}

test('la configuración lee participaciones y guarda la ronda en la misma transacción', async (t) => {
    const session = { transaction: 'test' };
    let hasEntriesSession;
    let saveSession;
    t.mock.method(mongoose.connection, 'transaction', async (callback) => callback(session));
    t.mock.method(repository, 'getOrCreate', async (receivedSession) => {
        assert.equal(receivedSession, session);
        return currentRound();
    });
    t.mock.method(repository, 'hasEntries', async (_raffleId, receivedSession) => {
        hasEntriesSession = receivedSession;
        return false;
    });
    t.mock.method(repository, 'save', async (_round, receivedSession) => {
        saveSession = receivedSession;
    });

    const result = await raffle.updateConfig({
        activo: 'si',
        montoMinimo: '125000',
        titulo: 'Sorteo configurado',
        descripcion: 'Compra y participa en el sorteo.',
    });

    assert.equal(hasEntriesSession, session);
    assert.equal(saveSession, session);
    assert.equal(result.titulo, 'Sorteo configurado');
    assert.equal(result.montoMinimoCents, 12500000);
});

test('la configuración no cambia el monto mínimo de una ronda con participaciones', async (t) => {
    const session = { transaction: 'test' };
    let saved = false;
    t.mock.method(mongoose.connection, 'transaction', async (callback) => callback(session));
    t.mock.method(repository, 'getOrCreate', async () => currentRound());
    t.mock.method(repository, 'hasEntries', async () => true);
    t.mock.method(repository, 'save', async () => {
        saved = true;
    });

    await assert.rejects(
        raffle.updateConfig({
            activo: 'si',
            montoMinimo: '125000',
            titulo: 'Sorteo actual',
            descripcion: 'Compra y participa',
        }),
        (error) => error.status === 409
    );
    assert.equal(saved, false);
});
