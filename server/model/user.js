const mongoose = require('mongoose');

var schema = new mongoose.Schema({
    authVersion: { type: Number, default: 0 },
    // Las semillas TOTP se cifran antes de persistirse. Los códigos de
    // recuperación se guardan como hashes y se consumen de forma atómica.
    mfaEnabled: { type: Boolean, default: false, select: false },
    mfaSecretEncrypted: { type: String, select: false },
    mfaRecoveryCodeHashes: { type: [String], default: [], select: false },
    mfaLastStep: { type: Number, select: false },
    verificationCodeHash: { type: String, select: false },
    verificationSentAt: Date,
    resetPasswordHash: { type: String, select: false },
    resetPasswordExpire: { type: Date, select: false },

    nombre: {
        type: String,
        required: true,
    },

    email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        maxlength: 254,
        unique: true,
    },

    password: {
        type: String,
        required: true,
        select: false,
    },

    telefono: {
        type: String,
        required: true,
    },

    // Identificación voluntaria para localizar compras; no se exige al registrarse.
    cedula: {
        type: String,
        trim: true,
        maxlength: 15,
        match: /^(?:|[0-9]{5,15})$/,
    },

    genero: {
        type: String,
    },

    direccion: {
        type: String,
        required: true,
    },

    barrio: {
        type: String,
    },

    ciudad: {
        type: String,
        default: 'Timbio',
    },

    puntoReferencia: {
        type: String,
    },

    ubicacion: {
        lat: Number,
        lng: Number,
    },

    rol: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'roldb',
        required: true,
    },

    estado: {
        type: String,
        enum: ['Activo', 'Inactivo'],
        default: 'Activo',
    },

    fechaRegistro: {
        type: Date,
        default: Date.now,
    },
    verified: {
        type: Boolean,
        default: false,
    },
    verificationCode: {
        type: String,
        default: null,
    },
    verificationExpire: {
        type: Date,
        default: null,
    },
});

schema.index({ estado: 1, fechaRegistro: -1, _id: -1 });
schema.index({ rol: 1, estado: 1 });
schema.index({ cedula: 1 });

const Userdb = mongoose.model('userdb', schema);

module.exports = Userdb;
