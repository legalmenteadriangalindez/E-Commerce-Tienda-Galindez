'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const controllerSource = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'js', 'AdminPaymentPoint.js'),
    'utf8'
);

function runInitialCartLoad(getCart) {
    const events = [];
    let complete;
    const completed = new Promise((resolve) => {
        complete = resolve;
    });

    const view = {
        input: () => ({ addEventListener() {} }),
        showFeedback(message, type) {
            events.push(`feedback:${type}:${message}`);
        },
        renderCart() {
            events.push('renderCart');
        },
        clearFeedback() {
            events.push('clearFeedback');
            complete();
        },
        showCartError(error) {
            events.push(`cartError:${error.message}`);
            complete();
        },
    };

    const window = {
        PointOfSaleApi: { getCart },
        PointOfSaleView: view,
    };

    vm.runInNewContext(controllerSource, { window });

    return { events, completed };
}

test(
    'el punto de facturación retira la carga inicial después de renderizar el carrito',
    { timeout: 1000 },
    async () => {
        const { events, completed } = runInitialCartLoad(async () => ({ cart: [] }));

        await completed;

        assert.deepEqual(events, [
            'feedback:loading:Cargando venta…',
            'renderCart',
            'clearFeedback',
        ]);
    }
);

test(
    'el punto de facturación conserva el error cuando falla la carga inicial',
    { timeout: 1000 },
    async () => {
        const { events, completed } = runInitialCartLoad(async () => {
            throw new Error('No se pudo cargar el carrito.');
        });

        await completed;

        assert.deepEqual(events, [
            'feedback:loading:Cargando venta…',
            'cartError:No se pudo cargar el carrito.',
        ]);
    }
);
