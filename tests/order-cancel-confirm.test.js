const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const cancellationScript = readFileSync(join(__dirname, '..', 'public', 'js', 'order-cancel-confirm.js'), 'utf8');

function submitForm({ confirmed = true, state = 'CANCELADA' } = {}) {
    let onSubmit;
    let confirmationMessage = '';
    let prevented = false;
    const button = { disabled: false };
    const stateSelect = { value: state };
    const form = {
        dataset: { orderNumber: 'ORD-2026-001' },
        querySelector: () => stateSelect,
        querySelectorAll: () => [button],
        addEventListener: (name, handler) => {
            if (name === 'submit') onSubmit = handler;
        },
    };

    runInNewContext(cancellationScript, {
        document: { querySelectorAll: () => [form] },
        window: {
            confirm: (message) => {
                confirmationMessage = message;
                return confirmed;
            },
        },
    });

    onSubmit({ preventDefault: () => (prevented = true) });
    return { button, confirmationMessage, prevented };
}

test('cancelar pedido confirma su número, estado y efecto sobre pagos', () => {
    const result = submitForm({ confirmed: false });

    assert.match(result.confirmationMessage, /ORD-2026-001/);
    assert.match(result.confirmationMessage, /CANCELADA/);
    assert.match(result.confirmationMessage, /no realiza reembolsos/);
    assert.equal(result.prevented, true);
    assert.equal(result.button.disabled, false);
});

test('al confirmar la cancelación se bloquea el botón para evitar doble clic', () => {
    const result = submitForm();

    assert.equal(result.prevented, false);
    assert.equal(result.button.disabled, true);
});

test('otros cambios de estado no abren la confirmación de cancelación', () => {
    const result = submitForm({ state: 'PREPARANDO' });

    assert.equal(result.confirmationMessage, '');
    assert.equal(result.prevented, false);
    assert.equal(result.button.disabled, false);
});

test('la acción usa el formulario CSRF protegido por permiso de gestión de pedidos', () => {
    const updateForm = readFileSync(join(__dirname, '..', 'views', 'admin', 'orders', 'update_order.ejs'), 'utf8');
    const statusPartial = readFileSync(
        join(__dirname, '..', 'views', 'include', 'order', 'partials', 'status-admin.ejs'),
        'utf8'
    );
    const adminRoutes = readFileSync(join(__dirname, '..', 'server', 'routes', 'admin', 'orders.routes.js'), 'utf8');

    assert.match(updateForm, /action="\/update-order\/<%= order\._id %>"/);
    assert.match(updateForm, /name="_csrf"/);
    assert.match(statusPartial, /value="CANCELADA"/);
    assert.match(adminRoutes, /router\.post\('\/update-order\/:id', requirePermission\(P\.ORDERS_MANAGE\)/);
});
