'use strict';

const mongoose = require('mongoose');

const itemSchema = new mongoose.Schema(
    {
        producto: { type: mongoose.Schema.Types.ObjectId, ref: 'productdb', required: true },
        varianteId: { type: mongoose.Schema.Types.ObjectId },
        cantidad: { type: Number, required: true, min: 1, max: 999 },
    },
    { _id: true }
);

const shoppingCartSchema = new mongoose.Schema(
    {
        usuario: { type: mongoose.Schema.Types.ObjectId, ref: 'userdb', required: true },
        items: { type: [itemSchema], default: [] },
        estado: { type: String, enum: ['ACTIVO', 'VACIO', 'COMPLETADO'], default: 'VACIO' },
        revision: { type: Number, default: 0, min: 0 },
    },
    { timestamps: true, collection: 'shoppingcarts' }
);

shoppingCartSchema.index({ usuario: 1 }, { unique: true });

module.exports = mongoose.models.ShoppingCart || mongoose.model('ShoppingCart', shoppingCartSchema);
