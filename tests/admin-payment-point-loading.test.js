'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const controllerPath = path.resolve(__dirname, '../public/js/AdminPaymentPoint.js');
const viewPath = path.resolve(__dirname, '../public/js/point-of-sale/pointOfSaleView.js');
const controllerSource = fs.readFileSync(controllerPath, 'utf8');
const viewSource = fs.readFileSync(viewPath, 'utf8');

function runInitialCartLoad(getCart) {
    const events = [];
    const view = {
        input() {
            return { addEventListener() {} };
        },
        showFeedback(message, type) {
            events.push(`feedback:${type}:${message}`);
        },
        renderCart() {
            events.push('renderCart');
        },
        clearFeedbackIfCurrent(message, type) {
            events.push(`clearIfCurrent:${type}:${message}`);
        },
        showCartError(error) {
            events.push(`cartError:${error.message}`);
        },
    };
    const window = {
        PointOfSaleApi: { getCart },
        PointOfSaleView: view,
    };

    vm.runInNewContext(controllerSource, { window });
    return events;
}

function createFeedbackView(state, message) {
    const icon = { className: '' };
    const feedback = {
        dataset: { state },
        setAttribute() {},
        querySelector() {
            return icon;
        },
    };
    const messageElement = { textContent: message };
    const elements = {
        billingFeedback: feedback,
        billingFeedbackMessage: messageElement,
    };
    const document = {
        getElementById(id) {
            return elements[id];
        },
    };
    const window = {};

    vm.runInNewContext(viewSource, { document, window });
    return { feedback, messageElement, view: window.PointOfSaleView };
}

test('el indicador se limpia después de renderizar el carrito inicial', async () => {
    const events = runInitialCartLoad(async () => ({ cart: [] }));
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(
        events.join('>'),
        'feedback:loading:Cargando venta…>renderCart>clearIfCurrent:loading:Cargando venta…'
    );
});

test('los errores de carga inicial se siguen mostrando', async () => {
    const events = runInitialCartLoad(async () => {
        throw new Error('No se pudo cargar el carrito.');
    });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(events.join('>'), 'feedback:loading:Cargando venta…>cartError:No se pudo cargar el carrito.');
});

test('limpia el aviso solo cuando sigue siendo el indicador de carga inicial', () => {
    const { feedback, messageElement, view } = createFeedbackView('loading', 'Cargando venta…');

    view.clearFeedbackIfCurrent('Cargando venta…', 'loading');

    assert.equal(feedback.dataset.state, 'status');
    assert.equal(messageElement.textContent, 'Busca un producto por nombre y agrega la cantidad necesaria a la venta.');
});

test('no reemplaza un mensaje más reciente de la venta', () => {
    const { feedback, messageElement, view } = createFeedbackView('success', 'Producto agregado a la venta.');

    view.clearFeedbackIfCurrent('Cargando venta…', 'loading');

    assert.equal(feedback.dataset.state, 'success');
    assert.equal(messageElement.textContent, 'Producto agregado a la venta.');
});
