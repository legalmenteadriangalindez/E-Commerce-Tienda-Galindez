const mongoose = require('mongoose');
const { integerCentsPath } = require('../services/money');

var schema = new mongoose.Schema({
    nombre: {
        type: String,
        required: true,
    },
    descripcion: {
        type: String,
    },
    fotos: {
        type: [String], // array de rutas
        validate: [(arr) => arr.length <= 4, 'Máximo 4 imágenes'],
    },
    marca: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'branddb',
        required: true,
    },
    categoria: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'categorydb',
        required: true,
    },
    proveedor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'providerdb',
    },

    precioCosto: {
        type: Number,
        required: true,
        min: [0, 'El precio de costo no puede ser negativo'],
    },

    // Fuente de verdad monetaria para nuevos registros. `precioCosto` se conserva
    // temporalmente como valor legible en COP para compatibilidad con vistas y
    // documentos anteriores a la migración.
    precioCostoCents: integerCentsPath(),

    precioVenta: {
        type: Number,
        required: true,
        min: [0, 'El precio de venta no puede ser negativo'],
    },

    // 1 COP = 100 centavos. Evita operar precios con punto flotante.
    precioVentaCents: integerCentsPath(),

    stock: {
        type: Number,
        default: 0,
        min: [0, 'El stock no puede ser negativo'],
        validate: {
            validator: Number.isInteger,
            message: 'El stock debe ser un número entero',
        },
    },

    stockMinimo: {
        type: Number,
        default: 0,
        min: [0, 'El stock mínimo no puede ser negativo'],
        validate: {
            validator: Number.isInteger,
            message: 'El stock mínimo debe ser un número entero',
        },
    },

    variantesActivas: {
        type: Boolean,
        default: false,
    },

    // Las definiciones y sus combinaciones son propias del producto. Se
    // guardan embebidas para no cambiar las colecciones ni los IDs existentes.
    atributos: {
        type: [
            new mongoose.Schema(
                {
                    nombre: { type: String, required: true, trim: true, maxlength: 60 },
                    opciones: { type: [String], required: true },
                },
                { _id: false }
            ),
        ],
        default: undefined,
    },

    variantes: {
        type: [
            new mongoose.Schema({
                nombre: { type: String, required: true, trim: true, maxlength: 500 },
                opciones: {
                    type: [
                        new mongoose.Schema(
                            {
                                atributo: { type: String, required: true, trim: true, maxlength: 60 },
                                valor: { type: String, required: true, trim: true, maxlength: 60 },
                            },
                            { _id: false }
                        ),
                    ],
                    required: true,
                },
                precioVentaCents: integerCentsPath(),
                precioCostoCents: integerCentsPath(),
                sku: { type: String, trim: true, maxlength: 80, default: '' },
                disponible: { type: Boolean, default: true },
                activo: { type: Boolean, default: true },
            }),
        ],
        default: undefined,
    },
    enPromocion: {
        type: Boolean,
        default: false,
    },

    // Un producto retirado conserva su historial de pedidos e inventario,
    // pero deja de estar disponible para nuevas ventas públicas.
    activo: {
        type: Boolean,
        default: true,
    },

    fechaIngreso: {
        type: Date,
        default: Date.now,
    },
});

schema.index({ fechaIngreso: -1, _id: -1 });
schema.index({ stock: 1, nombre: 1 });
schema.index({ categoria: 1, fechaIngreso: -1 });
schema.index({ marca: 1, fechaIngreso: -1 });
schema.index({ enPromocion: 1, fechaIngreso: -1, _id: -1 });
schema.index({ activo: 1, fechaIngreso: -1, _id: -1 });

const Productdb = mongoose.model('productdb', schema);

module.exports = Productdb;
