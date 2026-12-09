'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const controllerPath = path.resolve(__dirname, '../public/js/AdminPaymentPoint.js');
const controllerSource = fs.readFileSync(controllerPath, 'utf8');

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
        clearFeedback() {
            events.push('clearFeedback');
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

test('el indicador se limpia después de renderizar el carrito inicial', async () => {
    const events = runInitialCartLoad(async () => ({ cart: [] }));
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(events.join('>'), 'feedback:loading:Cargando venta…>renderCart>clearFeedback');
});

test('los errores de carga inicial se siguen mostrando', async () => {
    const events = runInitialCartLoad(async () => {
        throw new Error('No se pudo cargar el carrito.');
    });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(events.join('>'), 'feedback:loading:Cargando venta…>cartError:No se pudo cargar el carrito.');
});
