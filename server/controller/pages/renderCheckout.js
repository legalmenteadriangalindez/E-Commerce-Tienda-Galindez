const crypto = require('node:crypto');
const checkout = require('../../business/checkoutService');
const orders = require('../../business/orderService');
const { wrap } = require('../../http/handlers');
const { saveSession } = require('../../http/session');
const cartSession = require('../cartSession');

exports.checkout = (admin) =>
    wrap(async (req, res) => {
        const keyName = admin ? 'claveIdempotenciaCaja' : 'claveCheckout';
        const cart = await cartSession.getCart(req);
        if (!cart.length) return res.redirect('/view_cart');
        const checkoutPrefixes = admin ? ['CAJA', 'WEB'] : ['WOMPI', 'WEB'];
        const prior = req.session[keyName]
            ? await orders.findByCheckoutKeys(
                  checkoutPrefixes.map((prefix) => `${prefix}:${req.session.user._id}:${req.session[keyName]}`)
              )
            : null;
        if (prior?.estadoPago === 'PAGADO') {
            req.session.cart = [];
            delete req.session[keyName];
            await saveSession(req);
            return res.redirect(admin ? '/admin/payments?order=' + prior._id : '/venta-finalizada/' + prior._id);
        }
        if (prior && prior.estadoPago === 'PENDIENTE' && prior.inventario === 'RESERVADO') {
            return res.redirect(admin ? '/admin/payments?order=' + prior._id : '/venta-finalizada/' + prior._id);
        }
        if (prior) delete req.session[keyName];
        req.session[keyName] ||= crypto.randomUUID();
        if (cartSession.persistsForUser(req)) req.session.checkoutCartRevision = req.session.cartRevision;
        else delete req.session.checkoutCartRevision;
        const priced = await checkout.quote(cart);
        const shipping = checkout.shippingPolicy();
        await saveSession(req);
        res.render(admin ? 'admin/payment/payment_point' : 'client/payment/payment_point', {
            user: req.usuarioActual || req.session.user,
            productosCarrito: priced.productos.map((item) => ({
                ...item,
                precio: item.precioUnitario,
                precioCents: item.precioUnitarioCents,
            })),
            ...priced,
            shippingPriceCents: shipping.priceCents,
            freeShippingFromCents: shipping.freeAtCents,
            claveCheckout: req.session.claveCheckout,
            claveIdempotenciaCaja: req.session.claveIdempotenciaCaja,
            paymentMethods: admin
                ? [
                      {
                          value: 'CASH_AT_COUNTER',
                          label: 'Efectivo en caja',
                          description: 'Confirma el efectivo recibido en el mostrador.',
                      },
                      {
                          value: 'WOMPI_CARD',
                          label: 'Wompi (preferencia: tarjeta)',
                          description: 'La preferencia queda registrada; Wompi confirma el medio disponible y usado.',
                      },
                      {
                          value: 'WOMPI_NEQUI',
                          label: 'Wompi (preferencia: Nequi)',
                          description: 'La preferencia queda registrada; Wompi confirma el medio disponible y usado.',
                      },
                      {
                          value: 'CASH_ON_DELIVERY',
                          label: 'Efectivo contra entrega',
                          description: 'El repartidor confirma el efectivo al entregar.',
                      },
                  ]
                : [
                      {
                          value: 'WOMPI_CARD',
                          label: 'Wompi (preferencia: tarjeta)',
                          description: 'La preferencia queda registrada; Wompi confirma el medio disponible y usado.',
                      },
                      {
                          value: 'WOMPI_NEQUI',
                          label: 'Wompi (preferencia: Nequi)',
                          description: 'La preferencia queda registrada; Wompi confirma el medio disponible y usado.',
                      },
                      {
                          value: 'CASH_ON_DELIVERY',
                          label: 'Efectivo contra entrega',
                          description: 'Paga al recibir tu pedido.',
                      },
                  ],
        });
    });
