const OrderEmailEvent = require('../model/orderEmailEvent');
const moneyService = require('../services/money');
const { STATUS_LABELS } = require('../templates/orderNotification');
const { normalizeEmail, text } = require('./emailNotificationUtils');

const INVOICE_FALLBACK_EMAIL = 'tiendagalindez@gmail.com';

function snapshotOrder(order) {
    const source = typeof order?.toObject === 'function' ? order.toObject({ depopulate: true }) : order || {};
    const cliente = source.cliente || {};
    const direccion = source.direccionEnvio || {};

    const subtotalCents = moneyService.readCents(source.subtotalCents, source.subtotal);
    const impuestosCents = moneyService.readCents(source.impuestosCents, source.impuestos);
    const costoEnvioCents = moneyService.readCents(source.costoEnvioCents, source.costoEnvio);
    const descuentoCents = moneyService.readCents(source.descuentoCents, source.descuento);
    const totalCents = moneyService.readCents(source.totalCents, source.total);

    return {
        numeroOrden: text(source.numeroOrden, 'Pedido'),
        nombre: text(cliente.nombre, 'Cliente'),
        email: normalizeEmail(cliente.email),
        fecha: source.createdAt ? new Date(source.createdAt).toISOString() : new Date().toISOString(),
        subtotalCents,
        impuestosCents,
        costoEnvioCents,
        descuentoCents,
        totalCents,
        subtotal: moneyService.fromCents(subtotalCents),
        impuestos: moneyService.fromCents(impuestosCents),
        costoEnvio: moneyService.fromCents(costoEnvioCents),
        descuento: moneyService.fromCents(descuentoCents),
        total: moneyService.fromCents(totalCents),
        estado: text(source.estado, 'PENDIENTE'),
        estadoPago: text(source.estadoPago, 'PENDIENTE'),
        metodoPago: text(source.metodoPago, source.canal === 'CAJA' ? 'CASH_AT_COUNTER' : ''),
        direccion: {
            direccion: text(direccion.direccion),
            ciudad: text(direccion.ciudad),
            departamento: text(direccion.departamento),
            referencia: text(direccion.referencia),
        },
        productos: Array.isArray(source.productos)
            ? source.productos.slice(0, 100).map((item) => {
                  const precioUnitarioCents = moneyService.readCents(item.precioUnitarioCents, item.precioUnitario);
                  const itemSubtotalCents = moneyService.readCents(item.subtotalCents, item.subtotal);
                  return {
                      nombre:
                          text(item.nombre, 'Producto') +
                          (item.varianteNombre ? ' · ' + text(item.varianteNombre) : ''),
                      cantidad: Number.isSafeInteger(Number(item.cantidad)) ? Number(item.cantidad) : 0,
                      precioUnitarioCents,
                      subtotalCents: itemSubtotalCents,
                      precioUnitario: moneyService.fromCents(precioUnitarioCents),
                      subtotal: moneyService.fromCents(itemSubtotalCents),
                  };
              })
            : [],
    };
}

function eventData(order, type) {
    const datos = snapshotOrder(order);
    return {
        ...datos,
        tipo: type,
        estadoLabel: STATUS_LABELS[datos.estado] || datos.estado,
    };
}

async function queue(type, order, key, session, options = {}) {
    const datos = eventData(order, type);
    const email = datos.email || options.fallbackEmail || '';
    if (!order?._id || !email) return null;

    try {
        return await OrderEmailEvent.findOneAndUpdate(
            { clave: key },
            {
                $setOnInsert: {
                    clave: key,
                    tipo: type,
                    order: order._id,
                    destinatario: { nombre: datos.nombre, email },
                    datos,
                    estado: 'PENDIENTE',
                    proximoIntento: new Date(),
                },
            },
            { upsert: true, returnDocument: 'after', session }
        );
    } catch (error) {
        if (error.code === 11000) return OrderEmailEvent.findOne({ clave: key }).session(session || null);
        throw error;
    }
}

async function queueOrderReceived(order, session) {
    return queue('PEDIDO_RECIBIDO', order, `pedido:${order._id}:recibido`, session);
}

async function queueInvoice(order, session) {
    return queue('FACTURA_PEDIDO', order, `pedido:${order._id}:factura`, session, {
        fallbackEmail: INVOICE_FALLBACK_EMAIL,
    });
}

function statusEvent(state, orderId) {
    if (state === 'ENVIADA') return { type: 'AVISO_ENVIO', key: `pedido:${orderId}:envio` };
    if (state === 'ENTREGADA') return { type: 'AVISO_ENTREGA', key: `pedido:${orderId}:entrega` };
    return { type: 'CAMBIO_ESTADO', key: `pedido:${orderId}:estado:${state}` };
}

async function queueStatus(order, session) {
    const state = text(order?.estado, 'PENDIENTE');
    // Los estados con aviso especializado sustituyen al correo genérico para
    // no enviar dos mensajes por el mismo cambio de estado.
    const event = statusEvent(state, order?._id);
    return [await queue(event.type, order, event.key, session)];
}

async function queueRaffleWinner(entry, raffle, session) {
    const email = normalizeEmail(entry?.clienteEmail);
    const orderId = entry?.order?._id || entry?.order;
    if (!entry?._id || !orderId || !email) return null;

    const datos = {
        tipo: 'RIFA_GANADOR',
        nombre: text(entry.clienteNombre, 'Cliente'),
        email,
        numero: Number(entry.numero),
        titulo: text(raffle?.titulo, 'Sorteo de regalos'),
        seleccionadoEn: raffle?.ganador?.seleccionadoEn || new Date(),
        numeroOrden: text(entry.order?.numeroOrden, 'Pedido'),
    };
    const key = `rifa:${raffle?._id || 'principal'}:ganador:${entry._id}`;

    try {
        return await OrderEmailEvent.findOneAndUpdate(
            { clave: key },
            {
                $setOnInsert: {
                    clave: key,
                    tipo: 'RIFA_GANADOR',
                    order: orderId,
                    destinatario: { nombre: datos.nombre, email },
                    datos,
                    estado: 'PENDIENTE',
                    proximoIntento: new Date(),
                },
            },
            { upsert: true, returnDocument: 'after', session }
        );
    } catch (error) {
        if (error.code === 11000) return OrderEmailEvent.findOne({ clave: key }).session(session || null);
        throw error;
    }
}

module.exports = {
    INVOICE_FALLBACK_EMAIL,
    STATUS_LABELS,
    snapshotOrder,
    statusEvent,
    queueOrderReceived,
    queueInvoice,
    queueStatus,
    queueRaffleWinner,
};
