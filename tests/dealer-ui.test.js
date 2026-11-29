const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const readDealerOrderMarkup = () =>
    [
        'views/dealer/orders/read_orders.ejs',
        'views/dealer/orders/partials/dashboard-summary.ejs',
        'views/dealer/orders/partials/empty-state.ejs',
        'views/dealer/orders/partials/order-row.ejs',
    ]
        .map(read)
        .join('\n');
const readDealerOrderStyles = () =>
    read('public/css/dealer_read_orders.css') + read('public/css/dealer_read_orders-controls.css');

test('las operaciones de reparto conservan una fachada estable tras la modularización', () => {
    const delivery = require('../server/business/deliveryService');
    const operations = require('../server/business/deliveryOperations');
    const facadeSource = read('server/business/deliveryOperations.js');

    for (const name of [
        'listForAdmin',
        'listForDealer',
        'orderForDealer',
        'assignOrder',
        'unassignOrder',
        'reportIncident',
        'resolveIncident',
        'dashboardForDealer',
    ]) {
        assert.equal(typeof operations[name], 'function');
        assert.equal(operations[name], delivery[name]);
    }

    for (const moduleName of ['deliveryQueries', 'deliveryAssignments', 'deliveryIncidents', 'deliveryDashboard']) {
        assert.match(facadeSource, new RegExp(moduleName));
    }
});

test('el área dealer tiene identidad visual propia sin enlaces administrativos', () => {
    const header = read('views/include/_headerDealer.ejs');
    const footer = read('views/include/_footerDealer.ejs');

    assert.match(header, /<html lang="es">/);
    assert.match(header, /class="dealer-app"/);
    assert.match(header, /aria-label="Navegación del repartidor"/);
    assert.match(header, /aria-label="Abrir menú de cuenta"/);
    assert.match(header, /href="\/dealer\/perfil"/);
    assert.match(header, /href="\/dealer\/orders\/history"/);
    assert.doesNotMatch(footer, /admin-analytics|read-producto|read-user|billing-point/);
    assert.match(footer, /\/dealer\/orders\/read/);
    assert.match(footer, /\/dealer\/orders\/history/);
    assert.match(footer, /\/dealer\/perfil/);
    assert.match(footer, /\/change-password/);
    assert.match(footer, /dealer-footer__main/);
    assert.match(footer, /dealer-footer__nav/);
    assert.match(footer, /dealer-footer__status/);
    assert.doesNotMatch(footer, /dealer-footer__links|app-footer-container/);
    assert.match(footer, /bootstrap@5\.3\.8\/dist\/js\/bootstrap\.bundle\.min\.js/);
    assert.match(footer, /<\/body>\s*<\/html>/);

    const shell = read('public/css/dealer-shell.css');
    assert.match(shell, /body\.dealer-app > main[\s\S]*flex: 0 0 auto/);
    assert.match(shell, /body\.dealer-app \.dealer-orders-page[\s\S]*overflow: visible/);
    assert.match(shell, /\.dealer-footer__nav/);
});

test('las rutas de perfil del dealer conservan su contexto', () => {
    const routes = read('server/routes/dealer.routes.js');
    const controller = read('server/controller/pages/renderProfile.js');
    const form = read('views/dealer/profile/Edit_profile.ejs');

    assert.match(routes, /router\.get\('\/perfil', isLogged, isDealer, profilePageController\.profile_dealer\)/);
    assert.match(
        routes,
        /router\.get\('\/perfil\/editar', isLogged, isDealer, profilePageController\.update_profile_form_dealer\)/
    );
    assert.match(
        routes,
        /router\.post\('\/perfil\/editar\/:id', isLogged, isDealer, profilePageController\.update_profile_dealer\)/
    );
    assert.match(controller, /exports\.profile_dealer = showArea\('dealer', false, 'dealer'\)/);
    assert.match(controller, /exports\.update_profile_dealer = save\(false, \{ redirectTo: '\/dealer\/perfil'/);
    assert.match(form, /action="\/dealer\/perfil\/editar\/<%= user\._id %>"/);
    assert.doesNotMatch(form, /action="\/perfil\/editar\//);
    assert.match(form, /name="genero"/);
    assert.match(form, /name="puntoReferencia"/);
});

test('el dealer dispone de un historial de entregas de solo lectura', () => {
    const routes = read('server/routes/dealer.routes.js');
    const controller = read('server/controller/pages/renderDealer.js');
    const view = readDealerOrderMarkup();
    const rules = require('../server/business/deliveryRules');
    const delivery = require('../server/business/deliveryService');

    assert.match(
        routes,
        /router\.get\('\/orders\/history', isLogged, isDealer, dealerPageController\.history_orders\)/
    );
    assert.match(controller, /history_orders/);
    assert.match(controller, /history: true/);
    const historyFilter = delivery.buildDealerOrderFilter('507f1f77bcf86cd799439011', true, {
        status: '',
        search: '',
        from: null,
        to: null,
    });
    assert.deepEqual(historyFilter.$and[0], rules.completedDeliveryFilter());
    assert.deepEqual(historyFilter.$and[1], { repartidor: '507f1f77bcf86cd799439011' });
    assert.match(view, /history=1/);
    assert.match(view, /!isHistory && !isIncidentHistory/);
    assert.deepEqual(rules.completedDeliveryFilter(), {
        estado: 'ENTREGADA',
        estadoPago: 'PAGADO',
        inventario: 'CONFIRMADO',
    });
    assert.equal(rules.dealerActiveDeliveryFilter().$or[0].estado.$in.includes('ENTREGADA'), false);
});

test('el dealer dispone de una sección separada para incidencias y pedidos no completados', () => {
    const routes = read('server/routes/dealer.routes.js');
    const controller = read('server/controller/pages/renderDealer.js');
    const queries = read('server/business/deliveryQueries.js');
    const view = readDealerOrderMarkup();
    const header = read('views/include/_headerDealer.ejs');
    const footer = read('views/include/_footerDealer.ejs');
    const rules = require('../server/business/deliveryRules');
    const delivery = require('../server/business/deliveryService');

    assert.match(
        routes,
        /router\.get\('\/orders\/incidents', isLogged, isDealer, dealerPageController\.incident_orders\)/
    );
    assert.match(controller, /incident_orders/);
    assert.match(controller, /incidentHistory: true/);
    assert.match(queries, /nonCompletedDeliveryFilter/);
    assert.deepEqual(rules.nonCompletedDeliveryFilter(), {
        $or: [{ estado: 'CANCELADA' }, { 'incidenciasEntrega.0': { $exists: true } }],
    });
    assert.equal(delivery.normalizeDealerFilters({ status: 'CANCELADA' }, false, true).status, 'CANCELADA');
    assert.match(view, /Incidencias y fallidos/);
    assert.match(view, /incidenciasEntrega/);
    assert.match(view, /incidents=1/);
    assert.match(header, /href="\/dealer\/orders\/incidents"/);
    assert.match(footer, /href="\/dealer\/orders\/incidents"/);
});

test('la lista dealer conserva sus acciones y agrega soporte visual accesible', () => {
    const view = readDealerOrderMarkup();
    const styles = readDealerOrderStyles();

    for (const route of ['/dealer/orders/update/', '/dealer/orders/detail/']) assert.match(view, new RegExp(route));
    for (const label of ['Actualizar estado del pedido', 'Ver seguimiento del pedido'])
        assert.match(view, new RegExp(label));
    assert.match(view, /data-label="Estado"/);
    assert.match(view, /dealer-empty-state/);
    assert.match(styles, /@media \(max-width: 768px\)/);
    assert.match(styles, /min-height: var\(--ui-control-height\)/);
    assert.match(styles, /--ui-control-height-touch/);
});

test('todas las vistas del dealer usan el pie de página de reparto', () => {
    for (const relative of [
        'views/dealer/orders/read_orders.ejs',
        'views/dealer/orders/detail_orders.ejs',
        'views/dealer/orders/update_order.ejs',
        'views/dealer/profile/profile.ejs',
        'views/dealer/profile/Edit_profile.ejs',
    ]) {
        const source = read(relative);
        assert.match(source, /_footerDealer/);
        assert.doesNotMatch(source, /_footerAdmin/);
    }
});

test('el panel operativo del dealer muestra sus indicadores principales', () => {
    const controller = read('server/controller/pages/renderDealer.js');
    const dashboard = read('server/business/deliveryDashboard.js');
    const resources = read('server/config/pageResources.js');
    const view = readDealerOrderMarkup();
    const styles = read('public/css/dealer-dashboard.css');

    assert.match(controller, /dashboardForDealer/);
    assert.match(controller, /dashboard,\s/);
    assert.match(dashboard, /async function dashboardForDealer/);
    assert.match(resources, /dealer-dashboard\.css/);
    for (const label of [
        'Entregas pendientes',
        'Entregas en ruta',
        'Entregas completadas hoy',
        'Total recaudado contra entrega',
        'Pedidos atrasados',
    ]) {
        assert.match(view, new RegExp(label));
    }
    assert.match(view, /dealer-kpi-grid/);
    assert.match(styles, /@media \(max-width: 768px\)/);
});

test('el dealer puede filtrar y buscar sus entregas conservando el contexto', () => {
    const delivery = require('../server/business/deliveryService');
    const controller = read('server/controller/pages/renderDealer.js');
    const queries = read('server/business/deliveryQueries.js');
    const view = readDealerOrderMarkup();
    const updateView = read('views/dealer/orders/update_order.ejs');
    const detailView = read('views/dealer/orders/detail_orders.ejs');
    const styles = readDealerOrderStyles();

    const filters = delivery.normalizeDealerFilters(
        {
            search: '  ORD-123  ',
            status: 'enviada',
            from: '2026-11-01',
            to: '2026-11-13',
        },
        false
    );
    assert.equal(filters.search, 'ORD-123');
    assert.equal(filters.status, 'ENVIADA');
    assert.equal(filters.fromInput, '2026-11-01');
    assert.equal(filters.toInput, '2026-11-13');
    assert.match(delivery.buildDealerFilterQuery(filters), /search=ORD-123/);
    assert.throws(() => delivery.normalizeDealerFilters({ status: 'CANCELADA' }, false), /estado seleccionado/);
    assert.throws(() => delivery.normalizeDealerFilters({ from: '2026-02-30' }, false), /no existe/);

    assert.match(controller, /normalizeDealerFilters/);
    assert.match(queries, /buildDealerOrderFilter/);
    for (const field of ['name="search"', 'name="status"', 'name="from"', 'name="to"']) {
        assert.match(view, new RegExp(field));
    }
    assert.match(view, /dealerDetailSuffix/);
    assert.match(updateView, /name="filterSearch"/);
    assert.match(detailView, /dealerBackUrl/);
    assert.match(styles, /dealer-orders-filters/);
});

test('el detalle de un pedido activo ofrece acceso al formulario de actualización', () => {
    const controller = read('server/controller/pages/renderDealer.js');
    const detailView = read('views/dealer/orders/detail_orders.ejs');

    assert.match(controller, /const updateUrl = .*\/dealer\/orders\/update\//);
    assert.match(controller, /updateUrl,/);
    assert.match(detailView, /if \(!history && !incidentHistory\)/);
    assert.match(detailView, /href="<%= updateUrl %>"/);
    assert.match(detailView, /Actualizar entrega/);
});

test('el flujo de incidencias está conectado al dealer y al administrador', () => {
    const dealerRoutes = read('server/routes/dealer.routes.js');
    const dealerController = read('server/controller/pages/renderDealer.js');
    const adminRoutes = read('server/routes/admin/orders.routes.js');
    const adminController = read('server/controller/pages/renderDelivery.js');
    const orderModel = read('server/model/order.js');
    const orderCard = read('views/admin/delivery/partials/order-card.ejs');
    const updateView = read('views/dealer/orders/update_order.ejs');
    const detailView = read('views/dealer/orders/detail_orders.ejs');
    const partial = read('views/include/order/partials/delivery-incidents.ejs');
    const resources = read('server/config/pageResources.js');

    assert.match(dealerRoutes, /orders\/incidents/);
    assert.match(dealerController, /reportIncident/);
    assert.match(adminRoutes, /incidents\/.*resolve/);
    assert.match(adminController, /resolveIncident/);
    assert.match(orderModel, /incidenciasEntrega/);
    assert.match(orderCard, /Incidencias abiertas/);
    assert.match(updateView, /delivery-incidents/);
    assert.match(detailView, /delivery-incidents/);
    assert.match(partial, /name="tipo"/);
    assert.match(partial, /name="nota"/);
    assert.match(resources, /dealer-incidents\.css/);
});

test('la entrega del dealer exige y conserva una foto como comprobante', () => {
    const routes = read('server/routes/dealer.routes.js');
    const controller = read('server/controller/pages/renderDealer.js');
    const orderService = read('server/business/orderService.js');
    const orderModel = read('server/model/order.js');
    const upload = read('server/middleware/upload.js');
    const media = read('server/business/mediaService.js');
    const appConfig = read('server/config/appConfig.js');
    const mediaController = read('server/controller/media_controller.js');
    const deliveryProofService = read('server/business/deliveryProofService.js');
    const deliveryProofController = read('server/controller/deliveryProofController.js');
    const deliveryProofRoutes = read('server/routes/deliveryProof.routes.js');
    const form = read('views/dealer/orders/update_order.ejs');
    const sharedStatus = read('views/include/orders/delivery-status.ejs');
    const proof = read('views/include/order/partials/delivery-proof.ejs');
    const resources = read('server/config/pageResources.js');

    assert.match(routes, /upload\.privateSingle\('fotoEntrega',\s*'delivery-proof'\)/);
    assert.match(controller, /req\.file\s*\|\|\s*null/);
    assert.match(orderService, /proofPhoto\s*=\s*null/);
    assert.match(orderService, /Debes adjuntar una foto como comprobante/);
    assert.match(orderService, /order\.comprobanteEntrega =/);
    assert.match(orderModel, /comprobanteEntrega/);
    assert.match(orderModel, /mediaId/);
    assert.match(orderModel, /private-media\/delivery-proof/);
    assert.match(upload, /image\/jpeg/);
    assert.match(media, /comprobanteEntrega\.fotoUrl/);
    assert.match(
        appConfig,
        /app\.get\('\/uploads\/\:filename', require\('\.\.\/controller\/media_controller'\)\.serve\)/
    );
    assert.match(mediaController, /delivery-proof/);
    assert.match(deliveryProofService, /findAuthorizedOrder/);
    assert.match(deliveryProofService, /isPrivateMediaId/);
    assert.match(deliveryProofController, /deliveryProofService/);
    assert.match(deliveryProofRoutes, /private-media\/delivery-proof\/:filename/);
    assert.match(deliveryProofRoutes, /isLogged/);
    assert.match(form, /enctype="multipart\/form-data"/);
    assert.match(form, /name="fotoEntrega"/);
    assert.match(form, /Obligatoria al confirmar la entrega/);
    assert.match(sharedStatus, /delivery-proof/);
    assert.match(proof, /deliveryProof\.fotoUrl/);
    assert.match(resources, /delivery-proof\.css/);
});