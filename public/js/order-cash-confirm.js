document.querySelectorAll('form[data-cash-confirm]').forEach((form) => {
    form.addEventListener('submit', (event) => {
        if (form.dataset.submitted === 'true') {
            event.preventDefault();
            return;
        }

        const orderNumber = form.dataset.orderNumber || 'este pedido';
        const orderTotal = form.dataset.orderTotal || 'el valor completo';
        const confirmed = window.confirm(
            '¿Confirmas que recibiste en efectivo ' +
                orderTotal +
                ' del pedido ' +
                orderNumber +
                '? El pago se marcará como recibido y la venta quedará registrada.'
        );

        if (!confirmed) {
            event.preventDefault();
            return;
        }

        form.dataset.submitted = 'true';
        form.querySelectorAll('button[type="submit"], input[type="submit"]').forEach((button) => {
            button.disabled = true;
        });
    });
});
