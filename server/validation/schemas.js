'use strict';

const { z } = require('zod');

const objectId = z
    .string()
    .trim()
    .regex(/^[a-f\d]{24}$/i, 'Debe ser un identificador válido.');
const optionalObjectId = z.preprocess((value) => (value === '' ? undefined : value), objectId.optional());
const text = (max = 200) => z.string().trim().max(max);
const optionalText = (max = 200) => text(max).optional();

const passthrough = (shape) => z.object(shape).passthrough();

const pagination = passthrough({
    // Los controladores normalizan páginas menores que uno a la primera
    // página. Aceptamos esos valores para conservar la compatibilidad de los
    // enlaces existentes sin permitir números arbitrariamente grandes.
    page: z.coerce.number().int().min(-100000).max(100000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
});

const idParams = passthrough({ id: objectId });
const optionalIdQuery = pagination.extend({ id: objectId.optional() });

const login = passthrough({
    email: z.string().trim().email().max(254),
    password: z.string().min(1).max(72),
    rememberMe: z.union([z.literal('true'), z.boolean()]).optional(),
});

const register = passthrough({
    nombre: text(200).min(1),
    telefono: text(40).min(1),
    cedula: z
        .string()
        .trim()
        .regex(/^(?:|[0-9]{5,15})$/)
        .optional(),
    direccion: text(200).min(1),
    genero: optionalText(80),
    barrio: optionalText(120),
    ciudad: optionalText(120),
    puntoReferencia: optionalText(200),
    email: z.string().trim().email().max(254),
    password: z.string().min(12).max(72),
});

const verification = passthrough({
    email: z.string().trim().email().max(254),
    code: z
        .string()
        .regex(/^\d{6}$/, 'El código debe tener seis dígitos.')
        .optional(),
});
const forgotPassword = passthrough({ email: z.string().trim().email().max(254) });
const resetPassword = passthrough({
    token: z.string().regex(/^[a-f\d]{64}$/i),
    password: z.string().min(12).max(72),
});
const changePassword = z
    .object({
        currentPassword: z.string().min(1).max(72),
        password: z.string().min(12).max(72),
        confirmPassword: z.string().min(12).max(72),
        _csrf: optionalText(200),
    })
    .strict();
const adminMfaSetup = z.object({
    currentPassword: z.string().min(1).max(72),
    code: z.string().regex(/^\d{6}$/),
    _csrf: optionalText(200),
}).strict();
const adminMfaVerify = z.object({
    code: z.string().trim().regex(/^(?:\d{6}|[A-Fa-f\d\s-]{12,40})$/),
    _csrf: optionalText(200),
}).strict();

const category = passthrough({ nombre: text(100).min(1) });
const provider = passthrough({
    nombre: optionalText(160),
    contacto: optionalText(160),
    telefono: optionalText(40),
    email: z.union([z.literal(''), z.string().trim().email().max(254)]).optional(),
    direccion: optionalText(200),
    descripcion: optionalText(500),
    diasEntrega: z.coerce.number().int().min(0).max(365).optional(),
});
const brand = passthrough({ nombre: text(100).min(1) });
const role = passthrough({
    nombre: text(80).min(1),
    descripcion: optionalText(500),
    permisos: z.union([z.array(z.string().max(100)), z.string().max(2000)]).optional(),
});
const checkboxBoolean = z.preprocess((value) => {
    if (value === undefined) return undefined;
    const values = Array.isArray(value) ? value : [value];
    if (values.some((item) => item === true || item === 'true' || item === 'on')) return true;
    if (values.every((item) => item === false || item === 'false' || item === 'off')) return false;
    return value;
}, z.boolean().optional());
const product = passthrough({
    nombre: optionalText(200),
    descripcion: optionalText(5000),
    precioVenta: z.union([z.string(), z.number()]).optional(),
    precioCosto: z.union([z.string(), z.number()]).optional(),
    stock: z.coerce.number().int().min(0).max(100000000).optional(),
    stockMinimo: z.coerce.number().int().min(0).max(100000000).optional(),
    enPromocion: checkboxBoolean,
    variantesActivas: checkboxBoolean,
    variantesConfig: z.union([z.string().max(100000), z.record(z.string(), z.unknown())]).optional(),
    motivoStockInicial: optionalText(500),
    categoria: z.union([objectId, z.literal('')]).optional(),
    marca: z.union([objectId, z.literal('')]).optional(),
    proveedor: z.union([objectId, z.literal('')]).optional(),
    eliminarFotos: z.union([z.array(z.string().max(500)), z.string().max(500)]).optional(),
    _csrf: optionalText(200),
});
const inventoryMovementTypes = [
    'SALDO_INICIAL',
    'ENTRADA',
    'RESERVA',
    'VENTA',
    'LIBERACION',
    'DEVOLUCION',
    'DANO',
    'AJUSTE',
];
const inventoryMovementQuery = pagination.extend({
    producto: objectId.optional(),
    tipo: z.enum(inventoryMovementTypes).optional(),
});
const inventoryAdjustment = passthrough({
    producto: objectId,
    tipo: z.enum(['ENTRADA', 'DANO', 'AJUSTE']),
    cantidad: z.coerce.number().int().min(1).max(1000000),
    direccion: z.preprocess((value) => (value === '' ? undefined : value), z.enum(['SUMAR', 'RESTAR']).optional()),
    motivo: text(500).min(1),
    claveIdempotencia: z.string().uuid(),
}).superRefine((value, context) => {
    if (value.tipo === 'AJUSTE' && !value.direccion) {
        context.addIssue({
            code: 'custom',
            path: ['direccion'],
            message: 'Selecciona si el ajuste suma o resta stock.',
        });
    }
});
const user = passthrough({
    nombre: optionalText(200),
    cedula: z
        .string()
        .trim()
        .regex(/^(?:|[0-9]{5,15})$/)
        .optional(),
    email: z.string().trim().email().max(254).optional(),
    password: z.string().max(72).optional(),
    telefono: optionalText(40),
    direccion: optionalText(200),
    genero: optionalText(80),
    barrio: optionalText(120),
    ciudad: optionalText(120),
    puntoReferencia: optionalText(200),
    ubicacion: z.record(z.string(), z.number()).optional(),
    estado: z.enum(['Activo', 'Inactivo']).optional(),
    rol: objectId.optional(),
});
// El formulario de alta envía "" para Cliente predeterminado. En una
// actualización, un rol vacío sigue siendo inválido: nunca borra el rol.
const userCreate = user.extend({ rol: z.union([objectId, z.literal('')]).optional() });
const orderUpdate = passthrough({ estado: z.string().trim().min(1).max(40) });
const review = passthrough({
    producto: objectId.optional(),
    // Las peticiones de formularios llegan como texto, pero no debemos
    // convertir arrays, booleanos o valores como "1e0" en una calificación
    // válida antes de que el controlador pueda rechazarlos.
    calificacion: z
        .union([z.number().int().min(1).max(5), z.string().regex(/^[1-5]$/, 'La calificación debe ser de 1 a 5.')])
        .optional(),
    comentario: text(1000).optional(),
});
const adminReview = passthrough({
    texto: optionalText(1000),
    motivo: optionalText(500),
    oculta: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
    // El número de versión también puede llegar como texto desde un
    // formulario, pero solo se aceptan enteros decimales explícitos.
    version: z
        .union([
            z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
            z.string().regex(/^\d{1,16}$/, 'La versión debe ser un entero.'),
        ])
        .optional(),
    _csrf: optionalText(200),
    returnTo: optionalText(500),
});
const cartAdd = passthrough({
    productoId: objectId,
    varianteId: optionalObjectId,
    cantidad: z.coerce.number().int().min(1).max(999),
});
const cartRemove = passthrough({ productoId: objectId, varianteId: optionalObjectId });
const paymentPoint = passthrough({
    productos: z
        .array(
            passthrough({
                productoId: objectId,
                varianteId: optionalObjectId,
                cantidad: z.coerce.number().int().min(1).max(999),
            })
        )
        .min(1)
        .max(100),
});
const cartCheckout = passthrough({
    claveCheckout: z.string().uuid().optional(),
    totalCotizado: z.union([z.string(), z.number()]).optional(),
    email: z.string().trim().email().max(254).optional(),
    fullName: optionalText(120),
    phone: optionalText(40),
    address: optionalText(200),
    city: optionalText(100),
    department: optionalText(100),
    reference: optionalText(200),
    notes: optionalText(1000),
    metodoPago: z
        .preprocess(
            (value) => (typeof value === 'string' ? value.trim().toUpperCase() : value),
            z.enum(['WOMPI_CARD', 'WOMPI_NEQUI', 'CASH_ON_DELIVERY', 'CASH_AT_COUNTER'])
        )
        .optional(),
});
const salesQuery = pagination.extend({
    search: z.string().trim().max(100).optional(),
    from: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    to: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    estadoPago: z.string().trim().max(40).optional(),
    canal: z.string().trim().max(40).optional(),
    metodoPago: z.string().trim().max(40).optional(),
});
const searchQuery = pagination.extend({ search: z.string().trim().max(100).optional() });

module.exports = {
    objectId,
    pagination,
    idParams,
    optionalIdQuery,
    login,
    register,
    verification,
    forgotPassword,
    resetPassword,
    changePassword,
    adminMfaSetup,
    adminMfaVerify,
    category,
    provider,
    brand,
    role,
    product,
    inventoryMovementTypes,
    inventoryMovementQuery,
    inventoryAdjustment,
    user,
    userCreate,
    orderUpdate,
    review,
    adminReview,
    cartAdd,
    cartRemove,
    paymentPoint,
    cartCheckout,
    salesQuery,
    searchQuery,
};
