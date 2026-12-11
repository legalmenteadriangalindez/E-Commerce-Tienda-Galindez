'use strict';

(function () {
    const root = document.querySelector('[data-product-variant-config]');
    if (!root) return;

    const selects = [...root.querySelectorAll('[data-variant-attribute]')];
    const variants = (() => {
        try {
            return JSON.parse(root.dataset.productVariants || '[]');
        } catch {
            return [];
        }
    })();
    const button = root.querySelector('.add-to-cart-btn');
    const price = root.querySelector('[data-product-price]');
    const status = root.querySelector('[data-product-variant-status]');
    const productStock = Number(root.dataset.productStock || 0);
    const basePriceCents = Number(root.dataset.basePriceCents || 0);
    const currency = new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: 'COP',
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    });

    function values() {
        return new Map(selects.map((select) => [select.dataset.variantAttribute, select.value]));
    }

    function matchesVariant(variant, selected, exceptAttribute) {
        return (variant.opciones || []).every((option) => {
            if (option.atributo === exceptAttribute) return true;
            const current = selected.get(option.atributo);
            return current === undefined || current === option.valor;
        });
    }

    function updateOptions() {
        const selected = values();
        for (const select of selects) {
            const currentValue = select.value;
            for (const option of select.options) {
                option.disabled = !variants.some(
                    (variant) =>
                        variant.activo !== false &&
                        variant.disponible !== false &&
                        matchesVariant(variant, selected, select.dataset.variantAttribute) &&
                        (variant.opciones || []).some(
                            (entry) =>
                                entry.atributo === select.dataset.variantAttribute && entry.valor === option.value
                        )
                );
            }
            if (select.selectedOptions[0]?.disabled) {
                const firstEnabled = [...select.options].find((option) => !option.disabled);
                if (firstEnabled) select.value = firstEnabled.value;
                else select.value = currentValue;
            }
        }
    }

    function updateSelection() {
        updateOptions();
        const selected = values();
        const variant = variants.find(
            (entry) =>
                (entry.opciones || []).length === selects.length &&
                (entry.opciones || []).every((option) => selected.get(option.atributo) === option.valor)
        );
        const available = Boolean(variant && variant.activo !== false && variant.disponible !== false && productStock > 0);
        const priceCents = variant?.precioVentaCents ?? basePriceCents;
        if (price) price.textContent = currency.format(priceCents / 100);

        if (button) {
            button.dataset.variantId = available ? variant._id : '';
            button.disabled = !available;
        }
        if (status) {
            status.setAttribute('aria-invalid', String(!available));
            status.textContent = available
                ? 'Disponible: ' + productStock + (productStock === 1 ? ' unidad compartida.' : ' unidades compartidas entre variantes.')
                : variant
                  ? 'Esta opción no está disponible.'
                  : 'Selecciona una combinación disponible.';
        }
    }

    const firstAvailable = variants.find((variant) => variant.activo !== false && variant.disponible !== false);
    if (firstAvailable) {
        for (const select of selects) {
            const choice = firstAvailable.opciones?.find((option) => option.atributo === select.dataset.variantAttribute);
            if (choice) select.value = choice.valor;
        }
    }

    selects.forEach((select) => select.addEventListener('change', updateSelection));
    updateSelection();
})();
