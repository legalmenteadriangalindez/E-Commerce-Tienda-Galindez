const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const page = readFileSync(join(root, 'views', 'admin', 'orders', 'update_order.ejs'), 'utf8');
const script = readFileSync(join(root, 'public', 'js', 'order-cash-confirm.js'), 'utf8');
const route = readFileSync(join(root, 'server', 'routes', 'admin', 'payments.routes.js'), 'utf8');

function submitConfirmation(confirmed) {
    let handler;
    let message = '';
    let confirmCalls = 0;
    let prevented = false;
    const button = { disabled: false };
    const form = {
        dataset: { orderNumber: 'ORD-PRUEBA-001', orderTotal: '$ 35.000' },
        addEventListener: (eventName, callback) => {
            if (eventName === 'submit') handler = callback;
        },
        querySelectorAll: () => [button],
    };
    runInNewContext(script, {
        document: { querySelectorAll: () => [form] },
        window: {
            confirm: (value) => {
                confirmCalls++;
                message = value;
                return confirmed;
            },
        },
    });
    const event = { preventDefault: () => (prevented = true) };
    handler(event);
    return { button, confirmCalls, event, form, handler, message, prevented };
}

test('la pantalla limita el estado y la acción al efectivo contraentrega autorizado', () => {
    assert.match(page, /order\.metodoPago === 'CASH_ON_DELIVERY'/);
    assert.match(page, /can\('payments:manage'\)/);
    assert.match(page, /Pendiente de recepción/);
    assert.match(page, />Recibido</);
    assert.match(page, /action="\/admin\/payments\/<%= order\._id %>\/confirm-cash"/);
    assert.match(page, /name="_csrf"/);
    assert.match(page, /name="confirmar" value="si" required/);
    assert.match(page, /name="returnTo" value="update-order"/);
    assert.match(route, /requirePermission\(P\.PAYMENTS_MANAGE\)/);
});

test('cancelar la confirmación impide registrar el pago', () => {
    const result = submitConfirmation(false);
    assert.match(result.message, /ORD-PRUEBA-001/);
    assert.match(result.message, /\$ 35\.000/);
    assert.equal(result.prevented, true);
    assert.equal(result.button.disabled, false);
});

test('confirmar efectivo desactiva el botón y rechaza un segundo envío', () => {
    const result = submitConfirmation(true);
    assert.equal(result.button.disabled, true);
    assert.equal(result.form.dataset.submitted, 'true');
    let secondPrevented = false;
    result.handler({
        preventDefault: () => {
            secondPrevented = true;
        },
    });
    assert.equal(secondPrevented, true);
    assert.equal(result.confirmCalls, 1);
});
