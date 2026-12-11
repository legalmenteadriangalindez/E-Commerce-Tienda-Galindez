document.querySelectorAll('form[data-order-cancel-confirm]').forEach((form) => {
    const stateSelect = form.querySelector('select[name="estado"]');
    if (!stateSelect) return;

    form.addEventListener('submit', (event) => {
        if (stateSelect.value !== 'CANCELADA') return;

        const orderNumber = form.dataset.orderNumber || 'seleccionado';
        const confirmed = window.confirm(
            `¿Confirmas cancelar el pedido ${orderNumber}? Su estado cambiará a CANCELADA. Se liberará el inventario cuando corresponda; esta acción no realiza reembolsos.`
        );

        if (!confirmed) {
            event.preventDefault();
            return;
        }

        form.querySelectorAll('button[type="submit"], input[type="submit"]').forEach((button) => {
            button.disabled = true;
        });
    });
});
