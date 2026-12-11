const mongoose = require('mongoose');
const money = require('../services/money');
const wompi = require('./wompiService');
const raffle = require('./raffleService');
const notifications = require('./notificationService');
const delivery = require('./deliveryService');
const inventory = require('./inventoryService');
const persistence = require('./paymentPersistence');
const validation = require('./paymentValidation');
const cartRepository = require('./cartRepository');
const { CommerceError } = require('./commerceShared');

const WOMPI_RETRY_WINDOW_MS = 3 * 60 * 1000;
const FINAL_FAILURE_STATUSES = new Set(['DECLINED', 'VOIDED', 'ERROR']);

function retryDeadline(transaction, existingDeadline) {
    if (existingDeadline && Number.isFinite(new Date(existingDeadline).getTime())) {
        return new Date(existingDeadline);
    }

    const finalizedAt = Date.parse(transaction.finalized_at || '');
    const now = Date.now();
    const startedAt = Number.isFinite(finalizedAt) && finalizedAt <= now ? finalizedAt : now;
    return new Date(startedAt + WOMPI_RETRY_WINDOW_MS);
}

async function applyTransaction(transaction) {
    const id = validation.transactionId(transaction);
    validation.transactionStatus(transaction.status);
    await persistence.enqueue(id);

    return mongoose.connection.transaction(async (session) => {
        const event = await persistence.eventByTransaction(id, session);
        if (event.estado === 'RESUELTO' && event.status === transaction.status) return;
        event.status = transaction.status;
        event.reference = typeof transaction.reference === 'string' ? transaction.reference.slice(0, 150) : '';
        event.amountInCents = transaction.amount_in_cents;
        event.currency = transaction.currency;
        const order = await persistence.orderByReference(transaction.reference, session);
        if (
            !order ||
            transaction.currency !== 'COP' ||
            transaction.amount_in_cents !== money.readCents(order.totalCents, order.total)
        ) {
            event.estado = 'REVISION';
            event.detalle = 'Referencia, moneda o importe no coincide.';
            await persistence.saveEvent(event, session);
            return;
        }
        event.order = order._id;
        const paymentType = transaction.payment_method_type || transaction.payment_method?.type;
        if (typeof paymentType === 'string') order.metodoPagoConfirmado = paymentType.slice(0, 40);
        if (order.estadoPago === 'PAGADO' || order.estadoPago === 'REEMBOLSADO') {
            if (order.wompiTransactionId !== id && transaction.status === 'APPROVED') {
                event.estado = 'REVISION';
                event.detalle = 'Segundo cobro aprobado para la misma orden. Revisar devolución en Wompi.';
                order.incidenciaPago = event.detalle;
                await persistence.saveOrder(order, session);
            } else if (order.wompiTransactionId === id && transaction.status !== 'APPROVED') {
                event.estado = 'REVISION';
                event.detalle = 'Cambio posterior a un cobro confirmado. Conciliar en Wompi.';
            } else {
                event.estado = 'PROCESADO';
            }
            await persistence.saveEvent(event, session);
            return order;
        }
        if (transaction.status === 'PENDING') {
            event.estado = 'PENDIENTE';
            event.detalle = 'Esperando confirmación del proveedor.';
            order.incidenciaPago = 'Pago en proceso de confirmación.';
            await persistence.saveOrder(order, session);
            await persistence.saveEvent(event, session);
            return order;
        }
        if (transaction.status === 'APPROVED') {
            const inventoryWasReserved = order.inventario === 'RESERVADO';
            order.estadoPago = 'PAGADO';
            order.wompiRetryUntil = null;
            order.wompiTransactionId = id;
            order.pagoConfirmadoEn = new Date();
            if (order.inventario === 'RESERVADO') {
                order.inventario = 'CONFIRMADO';
                order.estado = 'PAGADA';
                order.incidenciaPago = '';
                event.estado = 'PROCESADO';
                event.detalle = '';
            } else {
                order.estado = 'REQUIERE_REVISION';
                order.incidenciaPago =
                    'Pago aprobado sin reserva vigente. Verificar existencias o devolver el pago en Wompi.';
                order.inventario = 'REVISION';
                event.estado = 'REVISION';
                event.detalle = order.incidenciaPago;
            }
            await persistence.recordSale(order, session);
            if (inventoryWasReserved) {
                await inventory.recordSale(order, session, {
                    actorName: 'Wompi',
                    reason: 'Pago aprobado y venta confirmada por Wompi',
                });
                await cartRepository.consumeOrderItems(order.usuario, order.productos, session);
            }
            await raffle.recordEligibleOrder(order, session);
            delivery.trackState(order, order.estado);
            await notifications.queueStatus(order, session);
            await persistence.closeOtherFinalFailureEvents(order._id, id, session);
        } else {
            if (
                FINAL_FAILURE_STATUSES.has(transaction.status) &&
                order.estadoPago === 'PENDIENTE' &&
                order.inventario === 'RESERVADO'
            ) {
                const retryUntil = retryDeadline(transaction, order.wompiRetryUntil);
                order.wompiRetryUntil = retryUntil;
                const otherAttemptPending = await persistence.hasOtherPendingTransaction(order._id, id, session);
                if (retryUntil > new Date() || otherAttemptPending) {
                    event.estado = 'PENDIENTE';
                    event.detalle = otherAttemptPending
                        ? 'Intento fallido; hay otra transacción Wompi pendiente.'
                        : 'Intento fallido; se conserva la reserva durante la ventana de reintento de Wompi.';
                    order.incidenciaPago = otherAttemptPending
                        ? 'Wompi está confirmando otro intento de pago.'
                        : 'Intento fallido; esperando una posible transacción de reintento de Wompi.';
                    await persistence.saveOrder(order, session);
                    await persistence.saveEvent(event, session);
                    return order;
                }
            }

            await inventory.release(order, session, {
                actorName: 'Wompi',
                reason: 'Reserva liberada porque Wompi rechazó el pago',
            });
            order.estadoPago = 'RECHAZADO';
            order.estado = 'CANCELADA';
            order.wompiRetryUntil = null;
            event.estado = 'PROCESADO';
            event.detalle = '';
            await persistence.closeOtherFinalFailureEvents(order._id, id, session);
            delivery.trackState(order, order.estado);
            await notifications.queueStatus(order, session);
        }
        await persistence.saveOrder(order, session);
        await persistence.saveEvent(event, session);
        return order;
    });
}

async function reconcile(id, fetchTransaction = wompi.consultarTransaccionWompi, expectedOrder) {
    const tx = await fetchTransaction(id);
    if (!tx || tx.id !== id) throw new CommerceError('No se pudo verificar el pago.', 502);
    if (expectedOrder && tx.reference !== expectedOrder.numeroOrden)
        throw new CommerceError('El pago no corresponde a este pedido.', 400);
    return applyTransaction(tx);
}

module.exports = { applyTransaction, reconcile };
