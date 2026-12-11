const mongoose = require('mongoose');
const money = require('../services/money');
const repository = require('./raffleRepository');
const rules = require('./raffleRules');
const rounds = require('./raffleRoundService');
const banner = require('../middleware/raffleBanner');

async function updateConfig(body, file) {
    const config = rules.parseConfig(body);
    let previousImage = '';
    const raffle = await mongoose.connection.transaction(async (session) => {
        const current = await repository.getOrCreate(session);
        if (current.estadoRonda === 'FINALIZADA' || current.ganador?.entrada) {
            throw rules.publicError('Esta ronda ya terminó. Reiníciala para configurar una nueva edición.', 409);
        }

        const hasEntries = await repository.hasEntries(current._id, session);
        const currentMinimumCents = money.readCents(current.montoMinimoCents, current.montoMinimo);
        const changesRoundSnapshot = rules.snapshotChanged(current, config, currentMinimumCents, hasEntries, file);
        if (changesRoundSnapshot) {
            throw rules.publicError('Esta ronda ya tiene participaciones. Reiníciala para cambiar su configuración.', 409);
        }

        previousImage = current.imagenUrl || '';
        current.activo = config.activo;
        current.montoMinimo = config.montoMinimo;
        current.montoMinimoCents = config.montoMinimoCents;
        current.titulo = config.titulo;
        current.descripcion = config.descripcion;
        if (config.quitarImagen) current.imagenUrl = '';
        if (file?.url) current.imagenUrl = file.url;
        await repository.save(current, session);
        return current;
    });

    if (previousImage && previousImage !== raffle.imagenUrl) {
        await require('./catalogMediaService').removeUnused(previousImage);
    }
    banner.clearCache();
    return raffle;
}

async function drawWinner() {
    const result = await rounds.drawWinner();
    banner.clearCache();
    return result;
}

async function resetRaffle() {
    const result = await rounds.resetRaffle();
    banner.clearCache();
    return result;
}

module.exports = {
    KEY: rules.KEY,
    getOrCreate: repository.getOrCreate,
    publicConfig: repository.publicConfig,
    countEntries: repository.countEntries,
    countEntriesForUser: repository.countEntriesForUser,
    updateConfig,
    adminData: repository.adminData,
    entriesForUser: repository.entriesForUser,
    entryForOrder: repository.entryForOrder,
    entriesForOrders: repository.entriesForOrders,
    recordEligibleOrder: rounds.recordEligibleOrder,
    annulRefundedOrder: rounds.annulRefundedOrder,
    drawWinner,
    resetRaffle,
};
