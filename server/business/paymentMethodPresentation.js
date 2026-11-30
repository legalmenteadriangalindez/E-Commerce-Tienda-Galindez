'use strict';

const LABELS = Object.freeze({
    CARD: 'Tarjeta con Wompi',
    NEQUI: 'Nequi con Wompi',
    PSE: 'PSE con Wompi',
    BANCOLOMBIA_TRANSFER: 'Transferencia Bancolombia con Wompi',
    BANCOLOMBIA_QR: 'QR Bancolombia con Wompi',
    DAVIPLATA: 'DaviPlata con Wompi',
    CASH_ON_DELIVERY: 'Efectivo contra entrega',
    CASH_AT_COUNTER: 'Efectivo en caja',
    WOMPI_CARD: 'Tarjeta con Wompi',
    WOMPI_NEQUI: 'Nequi con Wompi',
    WOMPI_OTHER: 'Otros medios con Wompi',
});

function paymentMethodLabel(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    const method = value.trim().toUpperCase();
    return LABELS[method] || `Wompi: ${method}`;
}

function paymentMethodCaption(preference, confirmed) {
    if (typeof confirmed === 'string' && confirmed.trim()) return 'Medio reportado por Wompi';
    const method = typeof preference === 'string' ? preference.trim().toUpperCase() : '';
    if (method === 'WOMPI_CARD' || method === 'WOMPI_NEQUI') return 'Preferencia registrada';
    return 'Medio de pago';
}

function paymentMethodReportLabel(value) {
    const method = typeof value === 'string' ? value.trim().toUpperCase() : '';
    if (method === 'WOMPI_CARD' || method === 'WOMPI_NEQUI') {
        const preference = method === 'WOMPI_CARD' ? 'tarjeta con Wompi' : 'Nequi con Wompi';
        return `Preferencia registrada: ${preference}`;
    }
    return paymentMethodLabel(value);
}

module.exports = { paymentMethodCaption, paymentMethodLabel, paymentMethodReportLabel };
