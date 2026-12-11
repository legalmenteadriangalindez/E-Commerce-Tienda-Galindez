'use strict';

(function () {
    document.addEventListener('click', async (event) => {
        const btn = event.target.closest('.add-to-cart-btn');
        if (!btn) return;
        const productoId = btn.dataset.id;
        const root = btn.closest('[data-product-variant-config]');
        const varianteId = root ? btn.dataset.variantId : '';
        if (root && !varianteId) return;
        const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || '';
        const body = { productoId, cantidad: 1 };
        if (varianteId) body.varianteId = varianteId;
        btn.disabled = true;
        try {
            const res = await fetch('/carrito/add', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-CSRF-Token': csrfToken,
                },
                credentials: 'include',
                body: JSON.stringify(body),
            });

            const data = await res.json();
            if (res.status === 401) {
                window.location.assign('/login');
                return;
            }
            if (!res.ok) throw new Error(data.message || 'No se pudo agregar el producto al carrito.');
            const cartCount = document.getElementById('cart-count');
            const payload = data.data || data;
            if (cartCount && Array.isArray(payload.cart)) {
                const total = payload.cart.reduce((acc, item) => acc + item.cantidad, 0);
                cartCount.textContent = total;
            }
        } catch (error) {
            console.error('ERROR:', error);
        } finally {
            btn.disabled = Boolean(root && !btn.dataset.variantId);
        }
    });
})();
