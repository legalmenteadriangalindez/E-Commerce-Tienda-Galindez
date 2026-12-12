const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const commerce = require('../server/business/commerceService');
const Order = require('../server/model/order');
const Sale = require('../server/model/sales');
const Detail = require('../server/model/saleDetails');
const Event = require('../server/model/paymentEvent');
const EmailEvent = require('../server/model/orderEmailEvent');
const InventoryMovement = require('../server/model/inventoryMovement');
const Raffle = require('../server/model/raffle');
const RaffleEntry = require('../server/model/raffleEntry');
const raffle = require('../server/business/raffleService');
const inventoryMovements = require('../server/business/inventoryMovementService');

test('importes en centavos y validación del carrito', () => {
    assert.equal(commerce.cents(123.45), 12345);
    for (const value of [-1, Infinity, NaN, 'texto', 12.123]) assert.throws(() => commerce.cents(value));
    const id = new mongoose.Types.ObjectId().toString();
    for (const cantidad of [0, -1, 1.5, 1000])
        assert.throws(() => commerce.normalizedCart([{ productoId: id, cantidad }]));
    assert.throws(() =>
        commerce.normalizedCart([
            { productoId: id, cantidad: 1 },
            { productoId: id, cantidad: 1 },
        ])
    );
});

test(
    'compras y pagos con transacciones reales en MongoDB temporal',
    {
        skip: process.env.COMMERCE_TEST_MONGO_URI ? false : 'Ejecuta npm run test:integration.',
    },
    async (t) => {
        const previousPaymentsEnabled = process.env.PAYMENTS_ENABLED;
        const previousWompiCheckoutEnabled = process.env.WOMPI_CHECKOUT_ENABLED;
        process.env.PAYMENTS_ENABLED = 'true';
        process.env.WOMPI_CHECKOUT_ENABLED = 'true';
        t.after(() => {
            if (previousPaymentsEnabled === undefined) delete process.env.PAYMENTS_ENABLED;
            else process.env.PAYMENTS_ENABLED = previousPaymentsEnabled;
            if (previousWompiCheckoutEnabled === undefined) delete process.env.WOMPI_CHECKOUT_ENABLED;
            else process.env.WOMPI_CHECKOUT_ENABLED = previousWompiCheckoutEnabled;
        });

        const app = await require('./helpers/reviewApp').startReviewApp(
            process.env.COMMERCE_TEST_MONGO_URI,
            (testApp) => {
                testApp.use(require('../server/routes/admin/inventory.routes'));
            }
        );
        t.after(() => app.close());
        await Promise.all(
            [Order, Sale, Detail, Event, EmailEvent, Raffle, RaffleEntry, InventoryMovement].map((model) =>
                model.init()
            )
        );
        const body = {
            fullName: 'Cliente de prueba',
            email: 'cliente@example.test',
            phone: '0000000000',
            address: 'Calle de prueba',
            city: 'Ciudad de prueba',
        };
        const make = (user, quantity = 1, key = randomUUID(), extra = {}) =>
            commerce.createOrder({
                userId: user._id,
                cart: [{ productoId: app.product.id, cantidad: quantity }],
                key,
                body,
                ...extra,
            });
        const tx = (order, status = 'APPROVED', id = randomUUID()) => ({
            id,
            reference: order.numeroOrden,
            currency: 'COP',
            amount_in_cents: commerce.cents(order.total),
            status,
        });
        const reset = async (stock) => {
            await Promise.all(
                [Order, Sale, Detail, Event, EmailEvent, Raffle, RaffleEntry, InventoryMovement].map((model) =>
                    model.deleteMany({})
                )
            );
            await Raffle.create({
                clave: 'principal',
                activo: true,
                montoMinimo: 0,
                titulo: 'Rifa de prueba',
                descripcion: 'Rifa de prueba',
            });
            await app.Product.updateOne({ _id: app.product._id }, { stock });
        };
        await t.test('doble clic crea una sola orden y reserva una sola vez', async () => {
            await reset(10);
            const key = randomUUID();
            const orders = await Promise.all([make(app.users.owner, 2, key), make(app.users.owner, 2, key)]);
            assert.equal(orders[0].id, orders[1].id);
            assert.equal(await Order.countDocuments(), 1);
            assert.equal((await app.Product.findById(app.product._id)).stock, 8);
            assert.equal(await Sale.countDocuments(), 0);
            assert.equal(await InventoryMovement.countDocuments({ pedido: orders[0]._id, tipo: 'RESERVA' }), 1);
            assert.equal(await InventoryMovement.countDocuments({ tipo: 'RESERVA' }), 1);
        });
        await t.test('cancelar una reserva libera stock una sola vez y registra fecha, actor e historial', async () => {
            await reset(10);
            const order = await make(app.users.owner, 2);
            await commerce.changeState(
                order.id,
                'CANCELADA',
                app.users.admin.id,
                false,
                'El cliente solicitó cancelar'
            );

            const cancelled = await Order.findById(order._id);
            const cancellationEvent = cancelled.seguimientoEntrega.find((event) => event.evento === 'CANCELADA');
            assert.equal(cancelled.estado, 'CANCELADA');
            assert.equal(cancelled.estadoPago, 'PENDIENTE');
            assert.equal(cancelled.inventario, 'LIBERADO');
            assert.equal((await app.Product.findById(app.product._id)).stock, 10);
            assert.equal(await InventoryMovement.countDocuments({ pedido: order._id, tipo: 'LIBERACION' }), 1);
            assert.ok(cancellationEvent.fecha instanceof Date);
            assert.equal(String(cancellationEvent.actor), String(app.users.admin.id));
            assert.match(cancellationEvent.mensaje, /El cliente solicitó cancelar/);
            assert.equal(await EmailEvent.countDocuments({ clave: `pedido:${order._id}:estado:CANCELADA` }), 1);
            assert.equal(await RaffleEntry.countDocuments({ order: order._id }), 0);

            await assert.rejects(
                commerce.changeState(order.id, 'CANCELADA', app.users.admin.id),
                { status: 409, message: 'El pedido ya está cancelado.' }
            );
            assert.equal((await app.Product.findById(app.product._id)).stock, 10);
            assert.equal(await InventoryMovement.countDocuments({ pedido: order._id, tipo: 'LIBERACION' }), 1);
            assert.equal(
                (await Order.findById(order._id)).seguimientoEntrega.length,
                cancelled.seguimientoEntrega.length
            );
        });
        await t.test('cancelar contra entrega en preparación repone la reserva confirmada', async () => {
            await reset(10);
            const order = await make(app.users.owner, 2, randomUUID(), {
                body: { ...body, metodoPago: 'CASH_ON_DELIVERY' },
            });
            await commerce.changeState(order.id, 'PREPARANDO', app.users.admin.id);
            await commerce.changeState(order.id, 'ENVIADA', app.users.admin.id);
            await commerce.changeState(order.id, 'CANCELADA', app.users.admin.id);

            const cancelled = await Order.findById(order._id);
            assert.equal(cancelled.estado, 'CANCELADA');
            assert.equal(cancelled.estadoPago, 'PENDIENTE');
            assert.equal(cancelled.inventario, 'LIBERADO');
            assert.equal((await app.Product.findById(app.product._id)).stock, 10);
            assert.equal(
                await InventoryMovement.countDocuments({ pedido: order._id, tipo: 'LIBERACION' }),
                1
            );
        });
        await t.test('no cancela pedidos pagados ni altera venta, inventario o participación', async () => {
            await reset(10);
            const order = await make(app.users.owner);
            await commerce.applyTransaction(tx(order));

            assert.equal(await RaffleEntry.countDocuments({ order: order._id }), 1);
            await assert.rejects(
                commerce.changeState(order.id, 'CANCELADA', app.users.admin.id),
                { status: 409 }
            );

            const unchanged = await Order.findById(order._id);
            assert.equal(unchanged.estado, 'PAGADA');
            assert.equal(unchanged.estadoPago, 'PAGADO');
            assert.equal(unchanged.inventario, 'CONFIRMADO');
            assert.equal((await app.Product.findById(app.product._id)).stock, 9);
            assert.equal(await Sale.countDocuments({ order: order._id }), 1);
            assert.equal(await RaffleEntry.countDocuments({ order: order._id }), 1);
        });
        await t.test('pedido inexistente no admite cancelación', async () => {
            const missingId = new mongoose.Types.ObjectId().toString();
            await assert.rejects(
                commerce.changeState(missingId, 'CANCELADA', app.users.admin.id),
                { status: 404 }
            );
        });
        await t.test('entradas, daños y ajustes manuales guardan actor, motivo y control idempotente', async () => {
            await reset(10);
            const key = randomUUID();
            await inventoryMovements.adjust(
                {
                    producto: app.product.id,
                    tipo: 'ENTRADA',
                    cantidad: 4,
                    motivo: 'Compra al proveedor de prueba',
                    claveIdempotencia: key,
                },
                app.users.owner
            );
            const repeated = await inventoryMovements.adjust(
                {
                    producto: app.product.id,
                    tipo: 'ENTRADA',
                    cantidad: 4,
                    motivo: 'Compra al proveedor de prueba',
                    claveIdempotencia: key,
                },
                app.users.owner
            );
            assert.equal(repeated.changed, false);
            await inventoryMovements.adjust(
                {
                    producto: app.product.id,
                    tipo: 'DANO',
                    cantidad: 2,
                    motivo: 'Dos unidades averiadas',
                    claveIdempotencia: randomUUID(),
                },
                app.users.admin
            );
            await inventoryMovements.adjust(
                {
                    producto: app.product.id,
                    tipo: 'AJUSTE',
                    cantidad: 3,
                    direccion: 'RESTAR',
                    motivo: 'Conteo físico',
                    claveIdempotencia: randomUUID(),
                },
                app.users.admin
            );
            assert.equal((await app.Product.findById(app.product._id)).stock, 9);
            const result = await inventoryMovements.list({ producto: app.product.id, tipo: 'DANO' });
            assert.equal(result.movimientos.length, 1);
            assert.equal(result.movimientos[0].deltaStock, -2);
            assert.equal(result.movimientos[0].stockAntes, 14);
            assert.equal(result.movimientos[0].stockDespues, 12);
            assert.equal(result.movimientos[0].actorNombre, 'Persona admin');
            assert.equal(result.movimientos[0].motivo, 'Dos unidades averiadas');
        });
        await t.test('los movimientos no descuentan más unidades que el stock disponible', async () => {
            await reset(10);
            await assert.rejects(
                inventoryMovements.adjust(
                    {
                        producto: app.product.id,
                        tipo: 'DANO',
                        cantidad: 11,
                        motivo: 'Daño mayor al stock disponible',
                        claveIdempotencia: randomUUID(),
                    },
                    app.users.admin
                ),
                (error) => error.status === 409
            );
            assert.equal((await app.Product.findById(app.product._id)).stock, 10);

            await assert.rejects(
                require('../server/business/inventoryService').debit(
                    [{ producto: new mongoose.Types.ObjectId(), cantidad: 1 }],
                    null,
                    { actorId: app.users.admin._id }
                ),
                (error) => error.status === 404
            );
            assert.equal(await InventoryMovement.countDocuments(), 0);
        });
        await t.test('el historial exige permisos y CSRF y muestra los movimientos guardados', async () => {
            await reset(10);
            const client = await app.actor('owner');
            const denied = await app.request(client, '/inventory/movements');
            assert.equal(denied.status, 403);

            const admin = await app.actor('admin');
            const noCsrf = await app.request(
                admin,
                '/inventory/movements/adjust',
                'POST',
                {
                    producto: app.product.id,
                    tipo: 'ENTRADA',
                    cantidad: 1,
                    motivo: 'Entrada desde la pantalla',
                    claveIdempotencia: randomUUID(),
                },
                false
            );
            assert.equal(noCsrf.status, 403);

            const saved = await app.request(admin, '/inventory/movements/adjust', 'POST', {
                producto: app.product.id,
                tipo: 'ENTRADA',
                cantidad: 1,
                motivo: 'Entrada desde la pantalla',
                claveIdempotencia: randomUUID(),
            });
            assert.equal(saved.status, 303);
            const page = await app.request(admin, '/inventory/movements?tipo=ENTRADA');
            assert.equal(page.status, 200);
            const html = await page.text();
            assert.match(html, /Historial de movimientos/);
            assert.match(html, /Entrada desde la pantalla/);
            assert.match(html, /Persona admin/);
        });
        await t.test('dos compradores compiten por la última unidad sin sobreventa', async () => {
            await reset(1);
            const attempts = await Promise.allSettled([make(app.users.owner), make(app.users.second)]);
            assert.equal(attempts.filter((item) => item.status === 'fulfilled').length, 1);
            assert.equal((await app.Product.findById(app.product._id)).stock, 0);
        });
        await t.test('el checkout rechaza otra reserva abierta y un total cotizado alterado', async () => {
            await reset(10);
            await make(app.users.owner);
            await assert.rejects(
                make(app.users.owner, 1, randomUUID()),
                (error) => error.status === 409 && /pago pendiente/i.test(error.message)
            );
            assert.equal(await Order.countDocuments(), 1);
            assert.equal((await app.Product.findById(app.product._id)).stock, 9);

            await reset(10);
            await assert.rejects(
                make(app.users.owner, 1, randomUUID(), { body: { ...body, totalCotizado: 1 } }),
                (error) => error.status === 409 && /precio cambió/i.test(error.message)
            );
            assert.equal(await Order.countDocuments(), 0);
            assert.equal((await app.Product.findById(app.product._id)).stock, 10);
        });
        await t.test('pago aprobado repetido no duplica venta ni descuento de inventario', async () => {
            await reset(10);
            const order = await make(app.users.owner, 2);
            const transaction = tx(order);
            await Promise.all([commerce.applyTransaction(transaction), commerce.applyTransaction(transaction)]);
            assert.equal(await Sale.countDocuments(), 1);
            assert.equal(await Detail.countDocuments(), 1);
            assert.equal((await app.Product.findById(app.product._id)).stock, 8);
            assert.equal((await Order.findById(order._id)).estado, 'PAGADA');
            assert.equal(await RaffleEntry.countDocuments(), 1);
            assert.equal((await RaffleEntry.findOne({ order: order._id })).numero, 1);
            const movements = await InventoryMovement.find({ pedido: order._id }).sort({ tipo: 1 }).lean();
            assert.deepEqual(movements.map((movement) => movement.tipo).sort(), ['RESERVA', 'VENTA']);
            assert.equal(movements.find((movement) => movement.tipo === 'RESERVA').deltaStock, -2);
            assert.equal(movements.find((movement) => movement.tipo === 'VENTA').deltaStock, 0);
            assert.ok(movements.every((movement) => movement.motivo && movement.createdAt));
            await commerce.applyTransaction(tx(order));
            assert.equal(await Event.countDocuments({ estado: 'REVISION' }), 1);
            assert.equal(await Sale.countDocuments(), 1);
        });
        await t.test('cada pedido elegible recibe un número visible solo para su cliente', async () => {
            await reset(10);
            const first = await make(app.users.owner);
            const second = await make(app.users.second);
            await commerce.applyTransaction(tx(first));
            await commerce.applyTransaction(tx(second));

            const entries = await RaffleEntry.find().sort({ numero: 1 }).lean();
            assert.deepEqual(
                entries.map((entry) => entry.numero),
                [1, 2]
            );
            assert.equal((await raffle.entryForOrder(first._id, app.users.owner._id)).numero, 1);
            assert.equal(await raffle.entryForOrder(first._id, app.users.second._id), null);
            assert.deepEqual(
                (await raffle.entriesForOrders(app.users.owner._id, [first._id])).map((entry) => entry.numero),
                [1]
            );
        });
        await t.test('dos pedidos elegibles concurrentes reciben números distintos y consecutivos', async () => {
            await reset(10);
            const [first, second] = await Promise.all([make(app.users.owner), make(app.users.second)]);

            await Promise.all([commerce.applyTransaction(tx(first)), commerce.applyTransaction(tx(second))]);

            const entries = await RaffleEntry.find().sort({ numero: 1 }).lean();
            assert.deepEqual(entries.map((entry) => entry.numero), [1, 2]);
            assert.equal(new Set(entries.map((entry) => entry.numero)).size, 2);
            assert.deepEqual(
                new Set(entries.map((entry) => String(entry.order))),
                new Set([String(first._id), String(second._id)])
            );
        });
        await t.test('un reembolso futuro anula la entrada y la excluye del sorteo', async () => {
            await reset(10);
            const refundedOrder = await make(app.users.owner);
            const validOrder = await make(app.users.second);
            await commerce.applyTransaction(tx(refundedOrder));
            await commerce.applyTransaction(tx(validOrder));

            await commerce.resolveOrder(
                refundedOrder.id,
                'DEVOLUCION',
                'Reembolso confirmado para validar la anulación de la participación',
                'REFUND-RAFFLE-TEST',
                app.users.admin.id
            );

            const refundedEntry = await RaffleEntry.findOne({ order: refundedOrder._id });
            assert.equal(refundedEntry.estado, 'ANULADA');
            assert.equal(await RaffleEntry.countDocuments({ raffle: refundedEntry.raffle, estado: { $ne: 'ANULADA' } }), 1);

            const winner = await raffle.drawWinner();
            assert.equal(String(winner.order), String(validOrder._id));
        });
        await t.test('el sorteo publica el número ganador y encola su aviso', async () => {
            await reset(10);
            const order = await make(app.users.owner);
            await commerce.applyTransaction(tx(order));

            const winner = await raffle.drawWinner();
            assert.equal(winner.numero, 1);
            assert.equal((await RaffleEntry.findOne({ order: order._id })).ganador, true);
            const publicData = await raffle.publicConfig();
            assert.equal(publicData, null);
            const winnerEmail = await EmailEvent.findOne({ tipo: 'RIFA_GANADOR' });
            assert.equal(winnerEmail.destinatario.email, 'cliente@example.test');
            assert.equal(winnerEmail.datos.numero, winner.numero);
        });
        await t.test('reiniciar crea una ronda nueva y conserva el historial anterior', async () => {
            await reset(10);
            const order = await make(app.users.owner);
            await commerce.applyTransaction(tx(order));
            const previousRound = await Raffle.findOne({ clave: 'principal' });
            const previousEntry = await RaffleEntry.findOne({ order: order._id });
            await raffle.drawWinner();

            const nextRound = await raffle.resetRaffle();
            assert.equal(nextRound.numeroRonda, previousRound.numeroRonda + 1);
            assert.equal(nextRound.estadoRonda, 'ACTIVA');
            assert.equal(nextRound.siguienteNumero, 1);

            const historical = await Raffle.findById(previousRound._id);
            assert.equal(historical.estadoRonda, 'FINALIZADA');
            assert.equal(await RaffleEntry.countDocuments({ raffle: previousRound._id }), 1);
            assert.equal((await RaffleEntry.findById(previousEntry._id)).ganador, true);
            assert.equal(await raffle.publicConfig(), null);
        });
        await t.test('rechazo libera la reserva una vez y un vencimiento no la libera otra vez', async () => {
            await reset(10);
            const order = await make(app.users.owner, 3);
            const transaction = tx(order, 'DECLINED');
            await commerce.applyTransaction(transaction);
            await commerce.applyTransaction(transaction);
            await commerce.expireReservations();
            assert.equal((await app.Product.findById(app.product._id)).stock, 10);
            assert.equal((await Order.findById(order._id)).estadoPago, 'RECHAZADO');
            assert.equal(await Sale.countDocuments(), 0);
            assert.deepEqual((await InventoryMovement.find({ pedido: order._id }).distinct('tipo')).sort(), [
                'LIBERACION',
                'RESERVA',
            ]);
        });
        await t.test('un importe o moneda alterados nunca confirman el pago', async () => {
            await reset(10);
            const order = await make(app.users.owner);
            await commerce.applyTransaction({ ...tx(order), amount_in_cents: 1 });
            await commerce.applyTransaction({ ...tx(order), currency: 'USD' });
            assert.equal((await Order.findById(order._id)).estadoPago, 'PENDIENTE');
            assert.equal(await Event.countDocuments({ estado: 'REVISION' }), 2);
            assert.equal(await Sale.countDocuments(), 0);
        });
        await t.test('resuelve eventos de pago y conserva la incidencia mientras quede otra revisión', async () => {
            const reason = 'Transacción revisada por el administrador';
            const adminId = app.users.admin._id;

            await reset(10);
            const processed = await Event.create({ transactionId: randomUUID(), estado: 'PROCESADO' });
            await assert.rejects(
                commerce.resolveEvent(processed.id, reason, 'TICKET-0', adminId),
                (error) => error.status === 409
            );
            const orphan = await Event.create({ transactionId: randomUUID(), estado: 'REVISION' });
            await commerce.resolveEvent(orphan.id, reason, 'TICKET-1', adminId);
            const resolvedOrphan = await Event.findById(orphan._id);
            assert.equal(resolvedOrphan.estado, 'RESUELTO');
            assert.equal(resolvedOrphan.resolucion.motivo, reason);

            await reset(10);
            const guardedOrder = await make(app.users.owner);
            guardedOrder.estado = 'REQUIERE_REVISION';
            guardedOrder.wompiTransactionId = 'tx-order-needs-review';
            await guardedOrder.save();
            const guardedEvent = await Event.create({
                transactionId: guardedOrder.wompiTransactionId,
                order: guardedOrder._id,
                estado: 'REVISION',
            });
            await assert.rejects(
                commerce.resolveEvent(guardedEvent.id, reason, 'TICKET-2', adminId),
                (error) => error.status === 409 && /resuelve el pedido/i.test(error.message)
            );

            await reset(10);
            const paidOrder = await make(app.users.owner);
            paidOrder.estado = 'PAGADA';
            paidOrder.incidenciaPago = 'Cobro duplicado pendiente de revisar';
            await paidOrder.save();
            const firstEvent = await Event.create({
                transactionId: randomUUID(),
                order: paidOrder._id,
                estado: 'REVISION',
            });
            const secondEvent = await Event.create({
                transactionId: randomUUID(),
                order: paidOrder._id,
                estado: 'REVISION',
            });
            await commerce.resolveEvent(firstEvent.id, reason, 'TICKET-3', adminId);
            assert.equal((await Order.findById(paidOrder._id)).incidenciaPago, 'Cobro duplicado pendiente de revisar');
            await commerce.resolveEvent(secondEvent.id, reason, 'TICKET-4', adminId);
            assert.equal((await Order.findById(paidOrder._id)).incidenciaPago, '');
        });
        await t.test('una devolución sin reintegro conserva el stock que ya se había descontado', async () => {
            await reset(10);
            const order = await make(app.users.owner, 2);
            await commerce.applyTransaction(tx(order));

            await commerce.resolveOrder(
                order.id,
                'DEVOLUCION',
                'Reembolso aprobado sin retorno de productos',
                'TICKET-SIN-REINTEGRO',
                app.users.admin.id
            );

            const completed = await Order.findById(order._id);
            assert.equal(completed.estadoPago, 'REEMBOLSADO');
            assert.equal(completed.inventario, 'CONFIRMADO');
            assert.equal((await app.Product.findById(app.product._id)).stock, 8);
            const movement = await InventoryMovement.findOne({ pedido: order._id, tipo: 'DEVOLUCION' });
            assert.equal(movement.deltaStock, 0);
            assert.match(movement.motivo, /sin reintegro/i);
        });
        await t.test('pago tardío se registra como cobrado con revisión; no se pierde el cobro', async () => {
            await reset(10);
            const order = await make(app.users.owner, 2);
            await Order.updateOne({ _id: order._id }, { reservaHasta: new Date(0) });
            await commerce.expireReservations();
            await commerce.expireReservations();
            assert.equal((await app.Product.findById(app.product._id)).stock, 10);
            await commerce.applyTransaction(tx(order));
            const actual = await Order.findById(order._id);
            assert.equal(actual.estadoPago, 'PAGADO');
            assert.equal(actual.estado, 'REQUIERE_REVISION');
            assert.equal(await Sale.countDocuments(), 1);
            assert.equal((await app.Product.findById(app.product._id)).stock, 10);
            assert.equal(
                await RaffleEntry.countDocuments({ order: order._id }),
                0,
                'Un pedido que requiere revisión no debe recibir participación.'
            );
            await assert.rejects(commerce.changeState(order.id, 'ENVIADA', app.users.admin.id));
        });
        await t.test('pago Wompi originado en caja permite recuperar una reserva vencida', async () => {
            await reset(10);

            const order = await make(app.users.admin, 2, randomUUID(), {
                channel: 'CAJA',
                body: { ...body, metodoPago: 'WOMPI_CARD' },
            });

            await Order.updateOne({ _id: order._id }, { reservaHasta: new Date(0) });
            await commerce.expireReservations();
            await commerce.applyTransaction(tx(order));

            let reviewed = await Order.findById(order._id);
            assert.equal(reviewed.estadoPago, 'PAGADO');
            assert.equal(reviewed.estado, 'REQUIERE_REVISION');
            assert.equal(reviewed.inventario, 'REVISION');

            await commerce.resolveOrder(
                order.id,
                'RESERVAR',
                'Existencias verificadas para recuperar la venta',
                'POS-WOMPI-RECOVERY',
                app.users.admin.id
            );

            reviewed = await Order.findById(order._id);
            assert.equal(reviewed.estado, 'PAGADA');
            assert.equal(reviewed.estadoPago, 'PAGADO');
            assert.equal(reviewed.inventario, 'CONFIRMADO');
            assert.equal((await app.Product.findById(app.product._id)).stock, 8);
            assert.equal(await Sale.countDocuments({ order: order._id }), 1);
        });
        await t.test('un pago pendiente conocido mantiene su reserva hasta conciliar', async () => {
            await reset(10);
            const order = await make(app.users.owner);
            const transaction = tx(order, 'PENDING');
            await commerce.applyTransaction(transaction);
            await Order.updateOne({ _id: order._id }, { reservaHasta: new Date(0) });
            await commerce.expireReservations();
            assert.equal((await app.Product.findById(app.product._id)).stock, 9);
            await commerce.runMaintenance(async (id) => ({ ...transaction, id, status: 'APPROVED' }));
            assert.equal((await Order.findById(order._id)).estadoPago, 'PAGADO');
        });
        await t.test('estados de entrega y confirmación explícita de caja', async () => {
            await reset(10);
            const order = await make(app.users.admin, 2, randomUUID(), { channel: 'CAJA' });
            await assert.rejects(commerce.changeState(order.id, 'PAGADA', app.users.admin.id));
            await commerce.confirmCash(order.id, app.users.admin.id);
            await commerce.confirmCash(order.id, app.users.admin.id);
            assert.equal(await Sale.countDocuments(), 1);

            const registeredSale = await Sale.findOne({ order: order._id });
            assert.equal(registeredSale.cliente, null);
            assert.equal(String(registeredSale.registradoPor), String(app.users.admin._id));

            await assert.rejects(commerce.changeState(order.id, 'ENTREGADA', app.users.admin.id));
            await assert.rejects(commerce.changeState(order.id, 'CANCELADA', app.users.admin.id));
            await commerce.changeState(order.id, 'PREPARANDO', app.users.admin.id);
            await commerce.changeState(order.id, 'ENVIADA', app.users.admin.id, true);
            await commerce.changeState(
                order.id,
                'ENTREGADA',
                app.users.admin.id,
                true,
                '',
                false,
                {
                    id: '507f1f77bcf86cd799439011',
                    url: '/private-media/delivery-proof/507f1f77bcf86cd799439011.webp',
                }
            );
            const completed = await Order.findById(order._id);
            assert.equal(
                completed.comprobanteEntrega.fotoUrl,
                '/private-media/delivery-proof/507f1f77bcf86cd799439011.webp'
            );
            assert.equal(String(completed.comprobanteEntrega.mediaId), '507f1f77bcf86cd799439011');
        });
        await t.test('el administrador confirma contraentrega y conserva un solo registro al repetir', async () => {
            await reset(10);
            const order = await make(app.users.owner, 1, randomUUID(), {
                body: { ...body, metodoPago: 'CASH_ON_DELIVERY' },
            });
            const confirmed = await commerce.confirmCash(order.id, app.users.admin.id);
            assert.equal(confirmed.estado, 'PAGADA');
            assert.equal(confirmed.estadoPago, 'PAGADO');
            assert.equal(String(confirmed.confirmadoPor), String(app.users.admin.id));
            assert.ok(confirmed.pagoConfirmadoEn instanceof Date);
            assert.equal((await app.Product.findById(app.product._id)).stock, 9);
            assert.equal(await Sale.countDocuments({ order: order._id, estadoPago: 'PAGADO' }), 1);
            assert.equal(await InventoryMovement.countDocuments({ pedido: order._id, tipo: 'VENTA' }), 1);
            assert.equal(await RaffleEntry.countDocuments({ order: order._id }), 1);
            assert.equal(await EmailEvent.countDocuments({ clave: 'pedido:' + order._id + ':factura' }), 1);

            await commerce.confirmCash(order.id, app.users.admin.id);
            assert.equal((await app.Product.findById(app.product._id)).stock, 9);
            assert.equal(await Sale.countDocuments({ order: order._id }), 1);
            assert.equal(await InventoryMovement.countDocuments({ pedido: order._id, tipo: 'VENTA' }), 1);
            assert.equal(await RaffleEntry.countDocuments({ order: order._id }), 1);
        });
        await t.test('contra entrega reserva inventario y exige confirmar efectivo al entregar', async () => {
            await reset(10);
            const order = await make(app.users.owner, 2, randomUUID(), {
                body: { ...body, metodoPago: 'CASH_ON_DELIVERY' },
            });
            assert.equal(order.canal, 'WEB');
            assert.equal(order.metodoPago, 'CASH_ON_DELIVERY');
            assert.equal(order.estadoPago, 'PENDIENTE');
            assert.equal(order.inventario, 'CONFIRMADO');
            assert.equal((await app.Product.findById(app.product._id)).stock, 8);

            await commerce.changeState(order.id, 'PREPARANDO', app.users.admin.id);
            await commerce.changeState(order.id, 'ENVIADA', app.users.admin.id);
            await assert.rejects(
                commerce.changeState(order.id, 'ENTREGADA', app.users.admin.id),
                /Confirma el efectivo/
            );
            await commerce.changeState(order.id, 'ENTREGADA', app.users.admin.id, false, '', true);

            const completed = await Order.findById(order._id);
            assert.equal(completed.estado, 'ENTREGADA');
            assert.equal(completed.estadoPago, 'PAGADO');
            assert.equal(await Sale.countDocuments(), 1);
            assert.equal((await app.Product.findById(app.product._id)).stock, 8);
        });
        await t.test('pago de otra referencia no altera el pedido del cliente', async () => {
            await reset(10);
            const order = await make(app.users.owner);
            const other = tx(order);
            other.reference = 'otra-referencia';
            await assert.rejects(commerce.reconcile(other.id, async () => other, order));
            assert.equal(await Event.countDocuments(), 0);
        });
        await t.test('revisión de pago tardío y devolución total reponen inventario una sola vez', async () => {
            await reset(10);
            const order = await make(app.users.owner, 2);
            await Order.updateOne({ _id: order._id }, { reservaHasta: new Date(0) });
            await commerce.expireReservations();
            const transaction = tx(order);
            await commerce.applyTransaction(transaction);
            await commerce.resolveOrder(
                order.id,
                'RESERVAR',
                'Existencias verificadas con la tienda',
                'PRUEBA-01',
                app.users.admin.id
            );
            assert.equal(
                await RaffleEntry.countDocuments({ order: order._id }),
                1,
                'El pedido debe recibir participación después de confirmar el inventario.'
            );
            assert.equal((await require('../server/business/analyticsService').summary()).totalSales, 1);
            assert.equal((await app.Product.findById(app.product._id)).stock, 8);
            assert.equal(await InventoryMovement.countDocuments({ pedido: order._id, tipo: 'RESERVA' }), 2);
            assert.equal(await InventoryMovement.countDocuments({ pedido: order._id, tipo: 'VENTA' }), 1);
            await assert.rejects(
                commerce.resolveOrder(
                    order.id,
                    'RESERVAR',
                    'No repetir la reserva de inventario',
                    'PRUEBA-02',
                    app.users.admin.id
                )
            );
            await commerce.resolveOrder(
                order.id,
                'DEVOLUCION',
                'Devolución total confirmada en proveedor',
                'PRUEBA-03',
                app.users.admin.id,
                true
            );
            assert.equal((await app.Product.findById(app.product._id)).stock, 10);
            assert.equal(await InventoryMovement.countDocuments({ pedido: order._id, tipo: 'DEVOLUCION' }), 1);
            assert.equal((await Sale.findOne({ order: order._id })).estadoPago, 'REEMBOLSADO');
            assert.equal((await require('../server/business/analyticsService').summary()).totalSales, 0);
            assert.equal((await require('../server/business/analyticsService').summary()).topProducts.length, 0);
            await assert.rejects(
                commerce.resolveOrder(
                    order.id,
                    'DEVOLUCION',
                    'No repetir la devolución confirmada',
                    'PRUEBA-04',
                    app.users.admin.id,
                    true
                )
            );
            await commerce.applyTransaction(transaction);
            assert.equal((await Order.findById(order._id)).estadoPago, 'REEMBOLSADO');
        });
    }
);
