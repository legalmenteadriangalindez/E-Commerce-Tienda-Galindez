'use strict';
const { isWompiPayment } = require('../business/commerceShared');
const {
    paymentMethodCaption,
    paymentMethodLabel: formatPaymentMethod,
} = require('../business/paymentMethodPresentation');
function plainObject(value) {
    if (value && typeof value.toObject === 'function') return value.toObject();
    return value || {};
}

function presentAdminPaymentOrder(value) {
    const order = plainObject(value);
    const paymentMethod = order.metodoPago || (order.canal === 'CAJA' ? 'CASH_AT_COUNTER' : 'WOMPI_CARD');
    const cashOnDelivery = order.metodoPago === 'CASH_ON_DELIVERY';
    const isCashPayment = ['CASH_AT_COUNTER', 'CASH_ON_DELIVERY'].includes(paymentMethod);

    const paymentMethodLabel = formatPaymentMethod(paymentMethod);

    return {
        ...order,
        paymentMethodLabel,
        paymentMethodCaption: paymentMethodCaption(paymentMethod),
        paymentMethodConfirmedLabel: formatPaymentMethod(order.metodoPagoConfirmado),
        canConfirmCash:
            isCashPayment && order.estadoPago === 'PENDIENTE' && ['RESERVADO', 'CONFIRMADO'].includes(order.inventario),
        confirmCashLabel: cashOnDelivery ? 'Confirmar efectivo recibido' : 'Confirmar pago recibido',
        canCancelOrder:
            order.estadoPago === 'PENDIENTE' &&
            (order.inventario === 'RESERVADO' || (cashOnDelivery && order.inventario === 'CONFIRMADO')) &&
            ['PENDIENTE', 'PREPARANDO', 'ENVIADA'].includes(order.estado),
        cancelOrderLabel: cashOnDelivery ? 'Cancelar pedido contra entrega' : 'Cancelar reserva pendiente',
        canManageDelivery:
            ['PAGADA', 'PREPARANDO', 'ENVIADA', 'ENTREGADA'].includes(order.estado) &&
            (order.estadoPago === 'PAGADO' || cashOnDelivery),
        canResolvePayment: order.estadoPago === 'PAGADO',
        canReserveAgain:
           order.estadoPago === 'PAGADO' &&
           order.estado === 'REQUIERE_REVISION' &&
           order.inventario === 'REVISION' &&
           isWompiPayment(order),
           };
}

function presentAdminPaymentEvent(value) {
    const event = plainObject(value);
    return {
        ...event,
        canResolve: event.estado === 'REVISION',
    };
}

module.exports = {
    presentAdminPaymentEvent,
    presentAdminPaymentOrder,
};
