const mongoose = require('mongoose');
const { integerCentsPath } = require('../services/money');
const { INCIDENT_TYPES, INCIDENT_STATUS, INCIDENT_STATUSES } = require('../config/deliveryIncidents');

const trackingSchema = new mongoose.Schema(
    {
        evento: {
            type: String,
            enum: [
                'PEDIDO_RECIBIDO',
                'PAGO_CONFIRMADO',
                'PREPARANDO',
                'ASIGNADO',
                'DESASIGNADO',
                'ENVIADA',
                'ENTREGADA',
                'CANCELADA',
                'REQUIERE_REVISION',
                'ACTUALIZACION',
            ],
            required: true,
        },
        mensaje: { type: String, required: true, maxlength: 500 },
        fecha: { type: Date, default: Date.now },
        actor: { type: mongoose.Schema.Types.ObjectId, ref: 'userdb' },
        visibleCliente: { type: Boolean, default: true },
    },
    { _id: true }
);

const deliveryIncidentSchema = new mongoose.Schema(
    {
        tipo: { type: String, enum: INCIDENT_TYPES, required: true },
        estado: { type: String, enum: INCIDENT_STATUSES, default: INCIDENT_STATUS.OPEN },
        nota: { type: String, maxlength: 500, default: '' },
        reportadoPor: { type: mongoose.Schema.Types.ObjectId, ref: 'userdb', required: true },
        reportadoEn: { type: Date, default: Date.now },
        resueltoPor: { type: mongoose.Schema.Types.ObjectId, ref: 'userdb' },
        resueltoEn: Date,
        resolucion: { type: String, maxlength: 500 },
    },
    { _id: true }
);

const deliveryProofSchema = new mongoose.Schema(
    {
        mediaId: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
        },
        fotoUrl: {
            type: String,
            required: true,
            maxlength: 300,
            match: /^\/private-media\/delivery-proof\/[a-f\d]{24}\.webp$/i,
        },
        cargadaEn: {
            type: Date,
            default: Date.now,
        },
        cargadaPor: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'userdb',
            required: true,
        },
    },
    { _id: false }
);

// El comprobante fotográfico de pago tiene un circuito de acceso distinto al
// comprobante de entrega. La URL nunca apunta al directorio público /uploads.
const paymentProofSchema = new mongoose.Schema(
    {
        mediaId: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
        },
        fotoUrl: {
            type: String,
            required: true,
            maxlength: 300,
            match: /^\/private-media\/payment-proof\/[a-f\d]{24}\.webp$/i,
        },
        cargadaEn: { type: Date, default: Date.now },
        cargadaPor: { type: mongoose.Schema.Types.ObjectId, ref: 'userdb', required: true },
    },
    { _id: false }
);

const orderSchema = new mongoose.Schema(
    {
        numeroOrden: {
            type: String,
            unique: true,
            required: true,
        },

        claveIdempotenciaCaja: {
            type: String,
            default: undefined,
        },

        claveCheckout: String,
        versionCarrito: { type: Number, min: 0 },
        canal: { type: String, enum: ['WOMPI', 'CAJA', 'WEB'] },
        // El canal indica de dónde nació la orden; este campo conserva el
        // medio elegido y permite distinguir caja de contra entrega.
        metodoPago: {
            type: String,
            enum: ['WOMPI_CARD', 'WOMPI_NEQUI', 'CASH_ON_DELIVERY', 'CASH_AT_COUNTER'],
        },
        metodoPagoConfirmado: { type: String, maxlength: 40 },
        inventario: { type: String, enum: ['RESERVADO', 'CONFIRMADO', 'LIBERADO', 'REVISION'] },
        reservaHasta: Date,
        // Conserva la reserva mientras Wompi permite reintentar con la misma referencia.
        wompiRetryUntil: Date,
        incidenciaPago: { type: String, maxlength: 500 },
        confirmadoPor: { type: mongoose.Schema.Types.ObjectId, ref: 'userdb' },
        pagoConfirmadoEn: Date,
        revisionPago: {
            accion: String,
            motivo: String,
            comprobante: String,
            comprobanteFoto: { type: paymentProofSchema, default: undefined },
            administrador: { type: mongoose.Schema.Types.ObjectId, ref: 'userdb' },
            fecha: Date,
        },
        historialPago: {
            type: [
                {
                    accion: String,
                    motivo: String,
                    comprobante: String,
                    comprobanteFoto: { type: paymentProofSchema, default: undefined },
                    administrador: { type: mongoose.Schema.Types.ObjectId, ref: 'userdb' },
                    fecha: Date,
                },
            ],
            select: false,
        },

        usuario: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'userdb',
            required: true,
        },

        // DATOS DEL CLIENTE
        cliente: {
            nombre: {
                type: String,
                required: true,
            },

            email: {
                type: String,
                required: true,
            },

            telefono: {
                type: String,
                required: true,
            },
        },

        // PRODUCTOS DE LA ORDEN
        productos: [
            {
                producto: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: 'productdb',
                    required: true,
                },

                nombre: {
                    type: String,
                    required: true,
                },

                varianteId: mongoose.Schema.Types.ObjectId,
                varianteNombre: String,
                carritoLineaId: mongoose.Schema.Types.ObjectId,
                opciones: {
                    type: [
                        new mongoose.Schema(
                            {
                                atributo: { type: String, required: true },
                                valor: { type: String, required: true },
                            },
                            { _id: false }
                        ),
                    ],
                    default: undefined,
                },
                cantidad: {
                    type: Number,
                    required: true,
                    min: 1,
                },

                precioUnitario: {
                    type: Number,
                    required: true,
                },
                precioUnitarioCents: integerCentsPath(),
                precioCostoUnitario: Number,
                precioCostoUnitarioCents: integerCentsPath(),

                subtotal: {
                    type: Number,
                    required: true,
                },
                subtotalCents: integerCentsPath(),
            },
        ],

        // TOTALES
        subtotal: {
            type: Number,
            required: true,
        },
        subtotalCents: integerCentsPath(),

        impuestos: {
            type: Number,
            default: 0,
        },
        impuestosCents: integerCentsPath({ default: 0 }),

        costoEnvio: {
            type: Number,
            default: 0,
        },
        costoEnvioCents: integerCentsPath({ default: 0 }),

        total: {
            type: Number,
            required: true,
        },
        totalCents: integerCentsPath(),
        descuento: {
            type: Number,
            default: 0,
            min: 0,
        },
        descuentoCents: integerCentsPath({ default: 0 }),
        // ESTADO DEL PAGO
        estadoPago: {
            type: String,
            enum: ['PENDIENTE', 'PAGADO', 'RECHAZADO', 'REEMBOLSADO'],
            default: 'PENDIENTE',
        },

        // ESTADO DE LA ORDEN
        estado: {
            type: String,
            enum: ['PENDIENTE', 'PAGADA', 'PREPARANDO', 'ENVIADA', 'ENTREGADA', 'CANCELADA', 'REQUIERE_REVISION'],
            default: 'PENDIENTE',
        },

        // DIRECCIÓN DE ENVÍO
        direccionEnvio: {
            nombreRecibe: {
                type: String,
            },

            telefono: {
                type: String,
            },

            departamento: {
                type: String,
            },

            ciudad: {
                type: String,
            },

            direccion: {
                type: String,
            },

            referencia: {
                type: String,
            },
        },

        // NOTAS DEL CLIENTE
        notasCliente: {
            type: String,
            default: '',
        },
        wompiTransactionId: {
            type: String,
        },

        // REPARTO Y SEGUIMIENTO
        repartidor: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'userdb',
            default: null,
        },
        asignacionReparto: {
            asignadoEn: Date,
            asignadoPor: { type: mongoose.Schema.Types.ObjectId, ref: 'userdb' },
            nota: { type: String, maxlength: 500 },
        },
        seguimientoEntrega: {
            type: [trackingSchema],
            default: [],
        },
        incidenciasEntrega: {
            type: [deliveryIncidentSchema],
            default: [],
        },
        // Una foto es el único comprobante solicitado para cerrar una entrega.
        // Se guarda la referencia de GridFS, nunca el binario dentro del pedido.
        comprobanteEntrega: {
            type: deliveryProofSchema,
            default: undefined,
        },
    },
    {
        timestamps: true,
    }
);

// ÍNDICES
orderSchema.index({ usuario: 1 });
orderSchema.index({ estado: 1 });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ createdAt: -1, _id: -1 });
orderSchema.index({ canal: 1, metodoPago: 1, _id: 1 });
orderSchema.index({ inventario: 1, reservaHasta: 1 });
orderSchema.index({ repartidor: 1, estado: 1, createdAt: -1 });
orderSchema.index({ repartidor: 1, 'incidenciasEntrega.estado': 1, 'incidenciasEntrega.reportadoEn': -1 });
orderSchema.index(
    { usuario: 1, canal: 1 },
    { unique: true, partialFilterExpression: { canal: 'WOMPI', inventario: 'RESERVADO' } }
);
orderSchema.index(
    { claveCheckout: 1 },
    {
        unique: true,
        partialFilterExpression: { claveCheckout: { $type: 'string' } },
    }
);

orderSchema.index(
    { wompiTransactionId: 1 },
    {
        unique: true,
        partialFilterExpression: {
            wompiTransactionId: { $type: 'string' },
        },
    }
);

orderSchema.index(
    { claveIdempotenciaCaja: 1 },
    {
        unique: true,
        partialFilterExpression: {
            claveIdempotenciaCaja: { $type: 'string' },
        },
    }
);

module.exports = mongoose.model('orderdb', orderSchema);
