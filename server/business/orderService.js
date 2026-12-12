const Order = require('../model/order');
const Userdb = require('../model/user');
const PaymentEvent = require('../model/paymentEvent');
const mongoose = require('mongoose');
const queryPage = require('./queryPage');
const search = require('./adminSalesSearch');
const { validId, BusinessError } = require('./errors');
const commerce = require('./commerceShared');
const inventory = require('./inventoryService');
const cartRepository = require('./cartRepository');
const payments = require('./paymentService');
const raffle = require('./raffleService');
const delivery = require('./deliveryService');
const notifications = require('./notificationService');
const media = require('./mediaService');
const populate = [
    ['usuario', 'nombre apellido email telefono'],
    ['productos.producto', 'nombre precioVenta precioVentaCents fotos'],
    ['repartidor', 'nombre email telefono'],
    ['asignacionReparto.asignadoPor', 'nombre email'],
    ['seguimientoEntrega.actor', 'nombre email'],
];

const NEXT_ORDER_STATE = Object.freeze({
    PAGADA: 'PREPARANDO',
    PREPARANDO: 'ENVIADA',
    ENVIADA: 'ENTREGADA',
});

const DEALER_ALLOWED_STATES = new Set(['PREPARANDO', 'ENVIADA', 'ENTREGADA']);

function hasOpenDeliveryIncident(order) {
    return (
        Array.isArray(order.incidenciasEntrega) &&
        order.incidenciasEntrega.some((incident) => incident.estado === 'ABIERTA')
    );
}

function assertDeliveryCanBeCompleted(order, state, dealer) {
    if (dealer && state === 'ENTREGADA' && hasOpenDeliveryIncident(order)) {
        throw new commerce.CommerceError('Resuelve la incidencia abierta antes de cerrar la entrega.', 409);
    }
}

async function assertDealerCanChangeOrder(order, dealer, actorId, session) {
    if (!dealer || String(order.repartidor || '') === String(actorId)) return;

    // En producción las rutas de repartidor ya entregan únicamente pedidos
    // asignados. El permiso Admin se conserva aquí para conciliaciones y
    // pruebas internas que simulan ese actor.
    const actor = await Userdb.findById(actorId).populate('rol', 'nombre').session(session);
    if (actor?.rol?.nombre !== 'Admin') {
        throw new commerce.CommerceError('El pedido no está asignado a este repartidor.', 403);
    }
}

function attachDeliveryProof(order, state, dealer, actorId, proofPhoto) {
    if (!dealer || state !== 'ENTREGADA') return;

    const mediaId = proofPhoto?.id;
    const fotoUrl = proofPhoto?.url;
    const parsedId = media.idFromUrl(fotoUrl);

    const expectedUrl = mediaId ? `/private-media/delivery-proof/${mediaId}.webp` : '';

    if (!mediaId || !parsedId || String(parsedId) !== String(mediaId) || fotoUrl !== expectedUrl) {
        throw new commerce.CommerceError('Debes adjuntar una foto como comprobante antes de marcar la entrega.', 400);
    }

    order.comprobanteEntrega = {
        mediaId,
        fotoUrl,
        cargadaEn: new Date(),
        cargadaPor: actorId,
    };
}

async function cancelOrder(order, actorId, note, session) {
    const cashDelivery = commerce.isCashOnDelivery(order);
    const canCancelCashDelivery =
        cashDelivery &&
        order.estadoPago === 'PENDIENTE' &&
        order.inventario === 'CONFIRMADO' &&
        ['PENDIENTE', 'PREPARANDO', 'ENVIADA'].includes(order.estado);
    const canCancelReservation = !cashDelivery && order.estadoPago === 'PENDIENTE' && order.inventario === 'RESERVADO';

    if (!canCancelCashDelivery && !canCancelReservation) {
        throw new commerce.CommerceError(
            'Solo se pueden cancelar reservas pendientes o pedidos contra entrega aún no cobrados.',
            409
        );
    }

    if (!cashDelivery && (await PaymentEvent.exists({ order: order._id, estado: 'PENDIENTE' }).session(session))) {
        throw new commerce.CommerceError('Espera la respuesta del proveedor antes de cancelar.', 409);
    }

    const releaseMetadata = {
        actorId,
        reason: `Pedido cancelado${note ? `: ${note}` : ''}`,
    };
    if (cashDelivery) await inventory.releaseConfirmed(order, session, releaseMetadata);
    else await inventory.release(order, session, releaseMetadata);
}

function validateProgression(order, state, dealer, cashConfirmed) {
    const cashDelivery = commerce.isCashOnDelivery(order);
    const payingAtDelivery = cashDelivery && state === 'ENTREGADA' && order.estadoPago === 'PENDIENTE';

    if (payingAtDelivery && !cashConfirmed) {
        throw new commerce.CommerceError('Confirma el efectivo recibido antes de cerrar la entrega.', 409);
    }

    const invalidTransition =
        (!cashDelivery && order.estadoPago !== 'PAGADO') ||
        order.inventario !== 'CONFIRMADO' ||
        (cashDelivery && order.estado === 'PENDIENTE' && state !== 'PREPARANDO' && !payingAtDelivery) ||
        ((!cashDelivery || order.estado !== 'PENDIENTE') && NEXT_ORDER_STATE[order.estado] !== state) ||
        (dealer && !DEALER_ALLOWED_STATES.has(state));

    if (invalidTransition) {
        throw new commerce.CommerceError(
            'Transición no permitida. Confirma primero el pago y sigue el orden de entrega.',
            409
        );
    }

    return { payingAtDelivery };
}

async function settleCashOnDelivery(order, actorId, session) {
    order.estadoPago = 'PAGADO';
    order.confirmadoPor = actorId;
    order.pagoConfirmadoEn = new Date();
    await payments.recordSale(order, session);
    await inventory.recordSale(order, session, {
        actorId,
        reason: 'Pago contra entrega confirmado al marcar la entrega',
    });
    await raffle.recordEligibleOrder(order, session);
}

async function get(id) {
    let query = Order.findById(validId(id, 'Pedido'));
    for (const item of populate) query = query.populate(...item);
    const order = await query.lean();
    if (!order) throw new BusinessError('Pedido no encontrado.', 404);
    return order;
}

async function findByCheckoutKeys(keys = []) {
    const values = Array.isArray(keys) ? keys.filter((value) => typeof value === 'string' && value) : [];
    if (!values.length) return null;
    return Order.findOne({ claveCheckout: { $in: values } }).lean();
}

async function listCustomerOrders(userId, page = 1, limit = 20) {
    const safePage = Math.max(1, Math.min(Number(page) || 1, 100000));
    const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
    const rows = await Order.find({ usuario: userId, canal: { $ne: 'CAJA' } })
        .sort({ createdAt: -1, _id: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit + 1)
        .lean();

    return {
        orders: rows.slice(0, safeLimit),
        page: safePage,
        more: rows.length > safeLimit,
    };
}

async function findCustomerOrder(id, userId) {
    return Order.findOne({ _id: validId(id, 'Pedido'), usuario: userId })
        .populate('repartidor', 'nombre')
        .lean();
}

async function findConfirmation(id) {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    return Order.findById(id).lean();
}

async function findByOrderNumber(orderNumber) {
    if (typeof orderNumber !== 'string' || !orderNumber.trim()) {
        return null;
    }

    return Order.findOne({
        numeroOrden: orderNumber.trim(),
    })
        .select('_id numeroOrden wompiTransactionId metodoPago canal')
        .lean();
}

async function listAdminPayments(orderId, page = 1, limit = 10) {
    const filter = orderId && mongoose.isObjectIdOrHexString(orderId) ? { _id: orderId } : {};
    const safeLimit = Math.max(1, Math.min(Number(limit) || 10, 50));
    const totalItems = await Order.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
    const requestedPage = Math.max(1, Math.min(Number(page) || 1, 100000));
    const safePage = Math.min(requestedPage, totalPages);
    const rows = await Order.find(filter)
        .populate('repartidor', 'nombre email telefono')
        .sort({ createdAt: -1, _id: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean();
    return { orders: rows, totalItems, page: safePage, limit: safeLimit, totalPages };
}

async function findRetryablePaymentOrder(id, userId, wompiMethods) {
    const methods = Array.isArray(wompiMethods) ? wompiMethods : [...(wompiMethods || [])];
    return Order.findOne({
        _id: validId(id, 'Pedido'),
        usuario: userId,
        $or: [{ metodoPago: { $in: methods } }, { canal: 'WOMPI', metodoPago: { $exists: false } }],
    });
}

async function changeState(id, state, actorId, dealer = false, note = '', cashConfirmed = false, proofPhoto = null) {
    if (!mongoose.isObjectIdOrHexString(id)) throw new commerce.CommerceError('Pedido inválido.');
    return mongoose.connection.transaction(async (session) => {
        const order = await Order.findById(id).session(session);
        if (!order) throw new commerce.CommerceError('Pedido no encontrado.', 404);

        assertDeliveryCanBeCompleted(order, state, dealer);
        await assertDealerCanChangeOrder(order, dealer, actorId, session);
        if (state === 'CANCELADA' && order.estado === 'CANCELADA') {
            throw new commerce.CommerceError('El pedido ya está cancelado.', 409);
        }
        if (state === order.estado) return order;

        attachDeliveryProof(order, state, dealer, actorId, proofPhoto);

        let payingAtDelivery = false;
        if (state === 'CANCELADA' && !dealer) {
            await cancelOrder(order, actorId, note, session);
        } else {
            ({ payingAtDelivery } = validateProgression(order, state, dealer, cashConfirmed));
            if (payingAtDelivery) {
                await settleCashOnDelivery(order, actorId, session);
            }
        }
        order.estado = payingAtDelivery ? 'ENTREGADA' : state;
        delivery.trackState(order, state, actorId, note);
        await notifications.queueStatus(order, session);
        await order.save({ session });
        if (payingAtDelivery) await cartRepository.consumeOrderItems(order.usuario, order.productos, session);
        return order;
    });
}

async function confirmCash(id, adminId) {
    return mongoose.connection.transaction(async (session) => {
        const order = await Order.findById(id).session(session);
        if (
            !order ||
            !commerce.CASH_METHODS.has(
                order.metodoPago || (order.canal === 'CAJA' ? commerce.PAYMENT_METHODS.CASH_AT_COUNTER : '')
            )
        )
            throw new commerce.CommerceError('La orden no corresponde a un pedido con pago en efectivo.', 409);
        if (order.estadoPago === 'PAGADO') {
            if (order.metodoPago === commerce.PAYMENT_METHODS.CASH_ON_DELIVERY) {
                await notifications.queueInvoice(order, session);
            }
            return order;
        }
        if (
            order.metodoPago === commerce.PAYMENT_METHODS.CASH_AT_COUNTER &&
            (order.inventario !== 'RESERVADO' || !order.reservaHasta || order.reservaHasta <= new Date())
        )
            throw new commerce.CommerceError('La reserva venció. Crea una nueva venta.', 409);
        if (
            order.metodoPago === commerce.PAYMENT_METHODS.CASH_ON_DELIVERY &&
            !['PENDIENTE', 'PREPARANDO', 'ENVIADA'].includes(order.estado)
        )
            throw new commerce.CommerceError(
                'El efectivo contra entrega solo se confirma antes de cerrar la entrega.',
                409
            );
        if (order.inventario !== 'RESERVADO' && order.inventario !== 'CONFIRMADO')
            throw new commerce.CommerceError(
                'El inventario del pedido no está disponible para confirmar el efectivo.',
                409
            );
        order.estadoPago = 'PAGADO';
        if (order.estado === 'PENDIENTE') order.estado = 'PAGADA';
        order.inventario = 'CONFIRMADO';
        order.confirmadoPor = adminId;
        order.pagoConfirmadoEn = new Date();
        await payments.recordSale(order, session);
        await inventory.recordSale(order, session, {
            actorId: adminId,
            reason: 'Pago en efectivo confirmado por administrador',
        });
        await raffle.recordEligibleOrder(order, session);
        delivery.trackState(order, order.estado, adminId);
        await notifications.queueStatus(order, session);
        await order.save({ session });
        await cartRepository.consumeOrderItems(order.usuario, order.productos, session);
        return order;
    });
}

module.exports = {
    get,
    findByCheckoutKeys,
    listCustomerOrders,
    findCustomerOrder,
    findConfirmation,
    findByOrderNumber,
    listAdminPayments,
    findRetryablePaymentOrder,
    list: async (query = {}) =>
        queryPage(Order, query, {
            filter: await search.orderSearchFilter(query.search),
            populate,
            sort: { createdAt: -1, _id: -1 },
        }),
    changeState,
    confirmCash,
};
