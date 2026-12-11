'use strict';

(function () {
    const manager = document.querySelector('[data-product-variant-manager]');
    if (!manager) return;

    const form = manager.closest('form');
    const toggle = manager.querySelector('[data-variants-toggle]');
    const editor = manager.querySelector('[data-variants-editor]');
    const attributesRoot = manager.querySelector('[data-variant-attributes]');
    const variantsRoot = manager.querySelector('[data-variant-list]');
    const message = manager.querySelector('[data-variant-message]');
    const configInput = manager.querySelector('[data-variant-config]');
    const maxVariants = 200;
    let state;

    try {
        state = JSON.parse(configInput.value || '{}');
    } catch {
        state = {};
    }
    state.atributos = Array.isArray(state.atributos) ? state.atributos : [];
    state.variantes = Array.isArray(state.variantes) ? state.variantes.map(normalizeInitialVariant) : [];

    function normalizeInitialVariant(variant) {
        return {
            _id: variant._id,
            opciones: Array.isArray(variant.opciones) ? variant.opciones : [],
            nombre: variant.nombre || '',
            sku: variant.sku || '',
            precioVenta: centsToInput(variant.precioVentaCents),
            precioCosto: centsToInput(variant.precioCostoCents),
            disponible: variant.disponible !== false,
            activo: variant.activo !== false,
        };
    }

    function centsToInput(cents) {
        if (cents === undefined || cents === null || cents === '') return '';
        return String(Number(cents) / 100);
    }

    function setMessage(text, isError = false) {
        message.textContent = text;
        message.classList.toggle('variant-editor__message--error', isError);
    }

    function valuesFromInput(value) {
        return value
            .split(/[\n,]/)
            .map((option) => option.trim())
            .filter(Boolean);
    }

    function readAttributes() {
        return [...attributesRoot.querySelectorAll('[data-attribute-row]')].map((row) => ({
            nombre: row.querySelector('[data-attribute-name]').value.trim(),
            opciones: valuesFromInput(row.querySelector('[data-attribute-options]').value),
        }));
    }

    function renderAttributes() {
        attributesRoot.replaceChildren();
        state.atributos.forEach((attribute, index) => {
            const row = document.createElement('div');
            row.className = 'variant-attribute';
            row.dataset.attributeRow = '';

            const nameLabel = document.createElement('label');
            nameLabel.textContent = 'Nombre del atributo';
            const nameInput = document.createElement('input');
            nameInput.type = 'text';
            nameInput.maxLength = 60;
            nameInput.placeholder = 'Ej. Talla, sabor, color';
            nameInput.value = attribute.nombre || '';
            nameInput.dataset.attributeName = '';
            nameLabel.appendChild(nameInput);

            const optionsLabel = document.createElement('label');
            optionsLabel.textContent = 'Opciones';
            const optionsInput = document.createElement('textarea');
            optionsInput.rows = 2;
            optionsInput.placeholder = 'Pequeño, mediano, grande';
            optionsInput.value = (attribute.opciones || []).join(', ');
            optionsInput.dataset.attributeOptions = '';
            optionsLabel.appendChild(optionsInput);

            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'variant-remove-attribute';
            remove.textContent = 'Eliminar atributo';
            remove.addEventListener('click', () => {
                state.atributos.splice(index, 1);
                renderAttributes();
                sync();
                setMessage('Atributo eliminado. Genera las combinaciones para actualizar las variantes.');
            });

            row.append(nameLabel, optionsLabel, remove);
            attributesRoot.appendChild(row);
        });
    }

    function key(options) {
        return options
            .map((option) => [option.atributo.toLocaleLowerCase(), option.valor.toLocaleLowerCase()])
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([a, b]) => a.length + ':' + a + b.length + ':' + b)
            .join('|');
    }

    function generateVariants() {
        const attributes = readAttributes();
        if (!attributes.length || attributes.some((attribute) => !attribute.nombre || !attribute.opciones.length)) {
            setMessage('Agrega un nombre y al menos una opción para cada atributo.', true);
            return;
        }
        let combinations = [[]];
        for (const attribute of attributes) {
            if (combinations.length * attribute.opciones.length > maxVariants) {
                setMessage('La configuración supera el límite de 200 combinaciones.', true);
                return;
            }
            combinations = combinations.flatMap((previous) =>
                attribute.opciones.map((valor) => [...previous, { atributo: attribute.nombre, valor }])
            );
        }

        const existing = new Map(state.variantes.map((variant) => [key(variant.opciones || []), variant]));
        state.atributos = attributes;
        state.variantes = combinations.map((opciones) => {
            const prior = existing.get(key(opciones));
            return {
                ...(prior?._id ? { _id: prior._id } : {}),
                opciones,
                nombre: opciones.map(({ atributo, valor }) => atributo + ': ' + valor).join(' · '),
                sku: prior?.sku || '',
                precioVenta: prior?.precioVenta || '',
                precioCosto: prior?.precioCosto || '',
                disponible: prior?.disponible !== false,
                activo: prior?.activo !== false,
            };
        });
        renderVariants();
        sync();
        setMessage(combinations.length + ' combinaciones listas para revisar.');
    }

    function updateVariant(index, field, value) {
        const variant = state.variantes[index];
        if (!variant) return;
        variant[field] = value;
        sync();
    }

    function field(label, type, value, fieldName) {
        const wrapper = document.createElement('label');
        wrapper.className = 'variant-table__field';
        wrapper.appendChild(document.createTextNode(label));
        const input = document.createElement('input');
        input.type = type;
        input.dataset.variantField = fieldName;
        if (type === 'number') {
            input.min = '0';
            input.step = '0.01';
        }
        input.value = value ?? '';
        wrapper.appendChild(input);
        return wrapper;
    }

    function checkbox(label, checked, fieldName) {
        const wrapper = document.createElement('label');
        wrapper.className = 'variant-table__check';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = checked;
        input.dataset.variantField = fieldName;
        wrapper.append(input, document.createTextNode(label));
        return wrapper;
    }

    function renderVariants() {
        variantsRoot.replaceChildren();
        if (!state.variantes.length) {
            const empty = document.createElement('p');
            empty.className = 'variant-list__empty';
            empty.textContent = 'Aún no hay combinaciones generadas.';
            variantsRoot.appendChild(empty);
            return;
        }
        const heading = document.createElement('h2');
        heading.textContent = 'Variantes del producto';
        variantsRoot.appendChild(heading);

        const table = document.createElement('div');
        table.className = 'variant-table';
        state.variantes.forEach((variant, index) => {
            const row = document.createElement('fieldset');
            row.className = 'variant-row';
            const legend = document.createElement('legend');
            legend.textContent = variant.nombre;
            row.appendChild(legend);
            row.append(field('SKU o referencia', 'text', variant.sku, 'sku'));
            row.append(field('Precio de venta (vacío usa el precio base)', 'number', variant.precioVenta, 'precioVenta'));
            row.append(field('Costo (vacío usa el costo base)', 'number', variant.precioCosto, 'precioCosto'));
            row.append(checkbox('Disponible', variant.disponible, 'disponible'));
            row.append(checkbox('Activa', variant.activo, 'activo'));
            row.addEventListener('input', (event) => {
                const input = event.target.closest('[data-variant-field]');
                if (input) updateVariant(index, input.dataset.variantField, input.type === 'checkbox' ? input.checked : input.value);
            });
            row.addEventListener('change', (event) => {
                const input = event.target.closest('[data-variant-field]');
                if (input) updateVariant(index, input.dataset.variantField, input.type === 'checkbox' ? input.checked : input.value);
            });
            table.appendChild(row);
        });
        variantsRoot.appendChild(table);
    }

    function sync() {
        configInput.value = JSON.stringify({
            atributos: state.atributos,
            variantes: state.variantes.map((variant) => ({
                ...(variant._id ? { _id: variant._id } : {}),
                opciones: variant.opciones,
                sku: variant.sku || '',
                precioVenta: variant.precioVenta || '',
                precioCosto: variant.precioCosto || '',
                disponible: variant.disponible !== false,
                activo: variant.activo !== false,
            })),
        });
    }

    manager.querySelector('[data-add-attribute]').addEventListener('click', () => {
        state.atributos = readAttributes();
        state.atributos.push({ nombre: '', opciones: [] });
        renderAttributes();
        sync();
        attributesRoot.querySelector('[data-attribute-row]:last-child [data-attribute-name]')?.focus();
    });

    manager.querySelector('[data-generate-variants]').addEventListener('click', () => {
        generateVariants();
    });

    attributesRoot.addEventListener('input', () => {
        state.atributos = readAttributes();
        sync();
    });

    toggle.addEventListener('change', () => {
        editor.hidden = !toggle.checked;
        sync();
    });

    form.addEventListener('submit', () => {
        state.atributos = readAttributes();
        sync();
    });

    renderAttributes();
    renderVariants();
})();
