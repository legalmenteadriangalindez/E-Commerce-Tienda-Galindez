'use strict';

const money = require('../services/money');
const schemas = require('../validation/schemas');
const { BusinessError } = require('./errors');

const MAX_ATTRIBUTES = 8;
const MAX_OPTIONS = 50;
const MAX_VARIANTS = 200;

function normalizeLabel(value, label, max = 60) {
    if (typeof value !== 'string') throw new BusinessError(`El ${label} debe ser texto.`);
    const normalized = value.trim();
    if (!normalized || normalized.length > max) {
        throw new BusinessError(`El ${label} debe tener entre 1 y ${max} caracteres.`);
    }
    return normalized;
}

function normalizeAttributes(value) {
    if (!Array.isArray(value) || value.length > MAX_ATTRIBUTES) {
        throw new BusinessError(`Configura como máximo ${MAX_ATTRIBUTES} atributos por producto.`);
    }
    const seenNames = new Set();
    return value.map((attribute) => {
        const nombre = normalizeLabel(attribute?.nombre, 'nombre del atributo');
        const nameKey = nombre.toLocaleLowerCase('es');
        if (seenNames.has(nameKey)) throw new BusinessError('Los nombres de atributos no se pueden repetir.');
        seenNames.add(nameKey);
        if (
            !Array.isArray(attribute?.opciones) ||
            attribute.opciones.length < 1 ||
            attribute.opciones.length > MAX_OPTIONS
        ) {
            throw new BusinessError(`El atributo “${nombre}” debe tener entre 1 y ${MAX_OPTIONS} opciones.`);
        }
        const seenOptions = new Set();
        const opciones = attribute.opciones.map((option) => {
            const normalized = normalizeLabel(option, 'opción');
            const optionKey = normalized.toLocaleLowerCase('es');
            if (seenOptions.has(optionKey)) throw new BusinessError(`Hay opciones repetidas en “${nombre}”.`);
            seenOptions.add(optionKey);
            return normalized;
        });
        return { nombre, opciones };
    });
}

function combinations(attributes) {
    if (!attributes.length) return [];
    let result = [[]];
    for (const attribute of attributes) {
        if (result.length * attribute.opciones.length > MAX_VARIANTS) {
            throw new BusinessError(`La combinación supera el máximo de ${MAX_VARIANTS} variantes por producto.`);
        }
        result = result.flatMap((prior) =>
            attribute.opciones.map((valor) => [...prior, { atributo: attribute.nombre, valor }])
        );
    }
    return result;
}

function combinationKey(options) {
    return options
        .map(({ atributo, valor }) => [String(atributo).toLocaleLowerCase('es'), String(valor).toLocaleLowerCase('es')])
        .sort(([left], [right]) => left.localeCompare(right, 'es'))
        .map(([atributo, valor]) => `${atributo.length}:${atributo}${valor.length}:${valor}`)
        .join('|');
}

function normalizeOptions(rawOptions, attributes) {
    if (!Array.isArray(rawOptions) || rawOptions.length !== attributes.length) {
        throw new BusinessError('Cada variante debe seleccionar una opción de todos sus atributos.');
    }
    const byName = new Map(attributes.map((attribute) => [attribute.nombre.toLocaleLowerCase('es'), attribute]));
    const selected = new Map();
    for (const raw of rawOptions) {
        const attributeName = normalizeLabel(raw?.atributo, 'atributo seleccionado');
        const attribute = byName.get(attributeName.toLocaleLowerCase('es'));
        if (!attribute) throw new BusinessError('La variante contiene un atributo que no existe.');
        const value = normalizeLabel(raw?.valor, 'opción seleccionada');
        if (!attribute.opciones.some((option) => option.toLocaleLowerCase('es') === value.toLocaleLowerCase('es'))) {
            throw new BusinessError(`La opción “${value}” no pertenece al atributo “${attribute.nombre}”.`);
        }
        if (selected.has(attribute.nombre.toLocaleLowerCase('es'))) {
            throw new BusinessError('La variante repite un atributo.');
        }
        selected.set(attribute.nombre.toLocaleLowerCase('es'), {
            atributo: attribute.nombre,
            valor: attribute.opciones.find(
                (option) => option.toLocaleLowerCase('es') === value.toLocaleLowerCase('es')
            ),
        });
    }
    return attributes.map((attribute) => selected.get(attribute.nombre.toLocaleLowerCase('es')));
}

function optionalPrice(value, label) {
    if (value === undefined || value === null || value === '') return undefined;
    try {
        const input = String(value).trim();
        if (!/^\d+(?:\.\d{1,2})?$/.test(input)) throw new Error();
        const cents = money.toCents(input);
        if (!Number.isSafeInteger(cents) || cents < 0) throw new Error();
        return cents;
    } catch {
        throw new BusinessError(`El ${label} de la variante no es válido.`);
    }
}

function currentVariantMap(current) {
    const variants = Array.isArray(current?.variantes) ? current.variantes : [];
    return new Map(variants.map((variant) => [combinationKey(variant.opciones || []), variant]));
}

function parseConfig(raw, current) {
    if (raw === undefined) {
        return {
            atributos: Array.isArray(current?.atributos) ? current.atributos : [],
            variantes: Array.isArray(current?.variantes) ? current.variantes : [],
            fromCurrent: true,
        };
    }
    if (typeof raw === 'string') {
        try {
            raw = JSON.parse(raw);
        } catch {
            throw new BusinessError('La configuración de variantes no tiene un formato válido.');
        }
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new BusinessError('La configuración de variantes no tiene un formato válido.');
    }
    return { atributos: raw.atributos, variantes: raw.variantes, fromCurrent: false };
}

function optionalVariantPrice(rawValue, centsValue, label) {
    const value = rawValue ?? (centsValue === undefined ? undefined : String(Number(centsValue) / 100));
    return optionalPrice(value, label);
}
function normalizeConfiguration(body, current, basePrices = {}) {
    const active =
        body.variantesActivas === undefined ? current?.variantesActivas === true : body.variantesActivas === true;
    const config = parseConfig(body.variantesConfig, current);
    if (config.fromCurrent) {
        if (active) {
            const attributes = normalizeAttributes(config.atributos);
            const expected = new Set(combinations(attributes).map(combinationKey));
            const actual = new Set(
                (config.variantes || []).map((variant) =>
                    combinationKey(normalizeOptions(variant.opciones, attributes))
                )
            );
            if (!attributes.length || actual.size !== expected.size || [...expected].some((key) => !actual.has(key))) {
                throw new BusinessError('Genera todas las combinaciones antes de activar las variantes.');
            }
        }
        return {
            variantesActivas: active,
            atributos: config.atributos,
            variantes: config.variantes,
        };
    }
    const atributos = normalizeAttributes(config.atributos);
    const rawVariants = config.variantes;
    if (!Array.isArray(rawVariants) || rawVariants.length > MAX_VARIANTS) {
        throw new BusinessError(`Configura como máximo ${MAX_VARIANTS} variantes por producto.`);
    }
    const allCombinations = combinations(atributos);
    if (active && (!atributos.length || rawVariants.length !== allCombinations.length)) {
        throw new BusinessError('Genera todas las combinaciones antes de activar las variantes.');
    }

    const allowed = new Set(allCombinations.map(combinationKey));
    const existingByCombination = currentVariantMap(current);
    const seenCombinations = new Set();
    const seenSkus = new Set();
    const variantes = rawVariants.map((rawVariant) => {
        const opciones = normalizeOptions(rawVariant?.opciones, atributos);
        const key = combinationKey(opciones);
        if (!allowed.has(key) || seenCombinations.has(key)) {
            throw new BusinessError('Hay combinaciones repetidas o inconsistentes.');
        }
        seenCombinations.add(key);
        const nombre = opciones.map(({ atributo, valor }) => `${atributo}: ${valor}`).join(' · ');
        const sku = rawVariant?.sku === undefined || rawVariant.sku === null ? '' : String(rawVariant.sku).trim();
        if (sku.length > 80) throw new BusinessError('La referencia de una variante admite máximo 80 caracteres.');
        if (sku) {
            const skuKey = sku.toLocaleLowerCase('es');
            if (seenSkus.has(skuKey)) throw new BusinessError('Las referencias SKU no se pueden repetir.');
            seenSkus.add(skuKey);
        }
        const precioVentaCents = optionalVariantPrice(
            rawVariant?.precioVenta,
            rawVariant?.precioVentaCents,
            'precio de venta'
        );
        const precioCostoCents = optionalVariantPrice(rawVariant?.precioCosto, rawVariant?.precioCostoCents, 'costo');
        const sale = precioVentaCents ?? basePrices.precioVentaCents;
        const cost = precioCostoCents ?? basePrices.precioCostoCents;
        if (Number.isSafeInteger(sale) && Number.isSafeInteger(cost) && sale < cost) {
            throw new BusinessError(`El precio de venta de “${nombre}” no puede ser menor a su costo.`);
        }
        const normalized = {
            nombre,
            opciones,
            sku,
            disponible: rawVariant?.disponible !== false,
            activo: rawVariant?.activo !== false,
            ...(precioVentaCents === undefined ? {} : { precioVentaCents }),
            ...(precioCostoCents === undefined ? {} : { precioCostoCents }),
        };
        const existing = existingByCombination.get(key);
        if (existing?._id) normalized._id = existing._id;
        return normalized;
    });

    if (active && seenCombinations.size !== allCombinations.length) {
        throw new BusinessError('Falta generar una o más combinaciones de atributos.');
    }
    return { variantesActivas: active, atributos, variantes };
}

function resolveVariant(product, variantId) {
    const baseSaleCents = money.readCents(product?.precioVentaCents, product?.precioVenta);
    const baseCostCents = money.readCents(product?.precioCostoCents, product?.precioCosto);
    const active = product?.variantesActivas === true;
    if (!active) {
        if (variantId) throw new BusinessError('Este producto ya no ofrece esa variante.', 409);
        return null;
    }
    if (!schemas.objectId.safeParse(variantId).success) {
        throw new BusinessError('Selecciona una variante del producto.', 400);
    }
    const variant = (product.variantes || []).find((entry) => String(entry._id) === String(variantId));
    if (!variant || variant.activo === false)
        throw new BusinessError('La variante seleccionada no está disponible.', 409);
    if (variant.disponible === false) throw new BusinessError('La variante seleccionada está agotada.', 409);
    return {
        id: String(variant._id),
        nombre: variant.nombre,
        opciones: (variant.opciones || []).map(({ atributo, valor }) => ({ atributo, valor })),
        precioVentaCents: variant.precioVentaCents ?? baseSaleCents,
        precioCostoCents: variant.precioCostoCents ?? baseCostCents,
    };
}

function publicVariants(product) {
    const baseSaleCents = money.readCents(product?.precioVentaCents, product?.precioVenta);
    return (product?.variantes || [])
        .filter((variant) => variant.activo !== false)
        .map((variant) => ({
            _id: String(variant._id),
            nombre: variant.nombre,
            opciones: (variant.opciones || []).map(({ atributo, valor }) => ({ atributo, valor })),
            disponible: variant.disponible !== false && Number(product.stock || 0) > 0,
            precioVentaCents: variant.precioVentaCents ?? baseSaleCents,
        }));
}

module.exports = {
    MAX_ATTRIBUTES,
    MAX_OPTIONS,
    MAX_VARIANTS,
    combinations,
    normalizeConfiguration,
    resolveVariant,
    publicVariants,
};
