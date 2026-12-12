const payments = require('../../business/paymentService');
const orders = require('../../business/orderService');
const emailNotifications = require('../../business/emailNotificationService');
const {
    CommerceError,
    isValidObjectId,
    isWompiPayment,
    validTransactionId,
} = require('../../business/commerceShared');
const catalogPagination = require('../../services/catalogPagination');
const { presentAdminPaymentEvent, presentAdminPaymentOrder } = require('../../pages/paymentOrderViewModel');
const { wrap } = require('../../http/handlers');
const { saveSession } = require('../../http/session');

async function handleWompiReturn(req) {
    if (!req.query || !Object.prototype.hasOwnProperty.call(req.query, 'id')) return null;

    const transactionId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const orderId = typeof req.query.order === 'string' ? req.query.order.trim() : '';
    const redirectUrl = isValidObjectId(orderId)
        ? `/admin/payments?order=${encodeURIComponent(orderId)}`
        : '/admin/payments';

    if (!validTransactionId(transactionId) || !isValidObjectId(orderId)) {
        req.session.commerceNotice =
            'No se pudo validar el retorno de Wompi. No se aplicaron cambios; verifica el pago desde la conciliación administrativa.';
        await saveSession(req);
        return redirectUrl;
    }

    const expectedOrder = await orders.get(orderId);
    if (!isWompiPayment(expectedOrder)) {
        req.session.commerceNotice =
            'El retorno de Wompi no corresponde a un pedido con pago en línea. No se aplicaron cambios.';
        await saveSession(req);
        return redirectUrl;
    }

    try {
        // La conciliación consulta Wompi en el servidor y verifica que la
        // referencia de la transacción coincida con este pedido.
        await payments.reconcile(transactionId, undefined, expectedOrder);
        req.session.commerceNotice = 'Retorno de Wompi consultado. Revisa el estado actualizado del pedido.';
    } catch {
        req.session.commerceNotice =
            'No se pudo verificar el retorno de Wompi. El pedido conserva su estado; si sigue pendiente, espera el webhook o realiza una conciliación manual.';
    }

    await saveSession(req);
    return redirectUrl;
}

exports.adminPayments = wrap(async (req, res) => {
    const returnUrl = await handleWompiReturn(req);
    if (returnUrl) return res.redirect(303, returnUrl);

    const page = Math.max(1, Math.min(Number.parseInt(req.query.page, 10) || 1, 100000));
    const limit = 10;
    const paymentPage = await orders.listAdminPayments(req.query.order, page, limit);
    const totalItems = paymentPage.totalItems;
    const pagination = catalogPagination.buildPagination(req, {
        page: paymentPage.page,
        limit,
        totalItems,
        totalPages: paymentPage.totalPages,
    });
    const orderRows = paymentPage.orders.map(presentAdminPaymentOrder);
    const events = (await payments.listPendingEvents(30)).map(presentAdminPaymentEvent);
    const selectedOrder = orderRows[0];
    if (
        selectedOrder?.estadoPago === 'PAGADO' &&
        req.session.claveIdempotenciaCaja &&
        selectedOrder.claveCheckout === `CAJA:${req.session.user._id}:${req.session.claveIdempotenciaCaja}`
    ) {
        req.session.cart = [];
        delete req.session.claveIdempotenciaCaja;
        await saveSession(req);
    }
    const notice = req.session.commerceNotice || '';
    delete req.session.commerceNotice;
    res.render('admin/payment/manage', {
        orders: orderRows,
        events,
        page: pagination.currentPage,
        more: pagination.nextUrl !== null,
        pagination,
        notice,
    });
});
exports.confirmCash = wrap(async (req, res) => {
    if (req.body.confirmar !== 'si') throw new CommerceError('Confirma que recibiste el dinero.');
    if (!isValidObjectId(req.params.id)) throw new CommerceError('Pedido inválido.');
    const order = await orders.confirmCash(req.params.id, req.session.user._id);
    if (order.metodoPago === 'CASH_ON_DELIVERY') {
        try {
            await emailNotifications.processInvoice(order._id);
        } catch (error) {
            console.error(
                JSON.stringify({
                    event: 'cash_on_delivery_invoice_dispatch_failed',
                    order: String(order._id),
                    message: typeof error.message === 'string' ? error.message.slice(0, 500) : 'Error desconocido',
                })
            );
        }
    }
    if (order.claveCheckout === `CAJA:${req.session.user._id}:${req.session.claveIdempotenciaCaja}`) {
        req.session.cart = [];
        delete req.session.claveIdempotenciaCaja;
    }
    const notice =
        order.metodoPago === 'CASH_ON_DELIVERY'
            ? 'Efectivo contra entrega recibido y venta registrada.'
            : 'Pago en caja confirmado y venta registrada.';
    if (req.body.returnTo === 'update-order' && order.metodoPago === 'CASH_ON_DELIVERY') {
        req.session.orderNotice = notice;
        await saveSession(req);
        return res.redirect(303, '/update-order?id=' + encodeURIComponent(order._id));
    }
    req.session.commerceNotice = notice;
    await saveSession(req);
    res.redirect(303, '/admin/payments?order=' + order._id);
});

exports.adminReconcile = wrap(async (req, res) => {
    const searchValue =
        typeof req.body.transactionId === 'string'
            ? req.body.transactionId.trim()
            : '';
    if (!validTransactionId(searchValue)) {
        throw new CommerceError('Número de pedido o ID de transacción inválido.');
    }
    let transactionId = searchValue;
    let expectedOrder = null;
    // Si comienza por ORD-, se interpreta como número de pedido.
    if (/^ORD-/i.test(searchValue)) {
        expectedOrder = await orders.findByOrderNumber(searchValue);
        if (!expectedOrder) {
            throw new CommerceError('No se encontró un pedido con ese número.', 404);
        }

        if (!expectedOrder.wompiTransactionId) {
            throw new CommerceError('Este pedido no tiene un ID de transacción de Wompi asociado. Verifica su método y estado de pago.',409);
        }
        transactionId = expectedOrder.wompiTransactionId;
    }
    await payments.reconcile(transactionId, undefined, expectedOrder);
    req.session.commerceNotice =
        'Consulta realizada correctamente. Revisa el estado del pago y las incidencias.';
    await saveSession(req);
    res.redirect(303, '/admin/payments');
});

exports.cancel = wrap(async (req, res) => {
    await orders.changeState(req.params.id, 'CANCELADA', req.session.user._id);
    res.redirect(303, '/admin/payments?order=' + req.params.id);
});
exports.resolveOrder = wrap(async (req, res) => {
    if (req.body.confirmar !== 'si') throw new CommerceError('Confirma la revisión antes de guardar.');
    const paymentProof = req.file?.url
        ? {
              mediaId: req.file.id,
              fotoUrl: req.file.url,
              cargadaEn: new Date(),
              cargadaPor: req.session.user._id,
          }
        : null;
    await payments.resolveOrder(
        req.params.id,
        req.body.accion,
        req.body.motivo,
        req.body.comprobante,
        req.session.user._id,
        req.body.reponer === 'si',
        paymentProof
    );
    req.session.commerceNotice = 'Revisión registrada. Se conservó el comprobante y el administrador responsable.';
    await saveSession(req);
    res.redirect(303, '/admin/payments?order=' + req.params.id);
});
exports.resolveEvent = wrap(async (req, res) => {
    if (req.body.confirmar !== 'si') throw new CommerceError('Confirma que resolviste la incidencia con el proveedor.');
    await payments.resolveEvent(req.params.id, req.body.motivo, req.body.comprobante, req.session.user._id);
    req.session.commerceNotice = 'Incidencia revisada y comprobante registrado.';
    await saveSession(req);
    res.redirect(303, '/admin/payments');
});
