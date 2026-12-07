'use strict';

const { ADMIN_PERMISSIONS, SYSTEM_ROLES, SYSTEM_ROLE_NAMES } = require('../config/permissions');

async function ensureSystemRoles(RoleModel, definitions) {
    if (!RoleModel || typeof RoleModel.updateOne !== 'function') {
        throw new TypeError('Se requiere un modelo de roles con el método updateOne().');
    }

    if (!Array.isArray(definitions)) {
        throw new TypeError('Las definiciones de roles deben ser un arreglo.');
    }

    const providedNames = new Set();

    for (const definition of definitions) {
        const nombre = definition?.nombre;
        if (!SYSTEM_ROLE_NAMES.includes(nombre)) {
            throw new Error(`El rol ${String(nombre)} no es un rol reservado del sistema.`);
        }
        if (providedNames.has(nombre)) {
            throw new Error(`El rol reservado ${nombre} está duplicado en el seed.`);
        }

        providedNames.add(nombre);
    }

    const missingNames = SYSTEM_ROLE_NAMES.filter((nombre) => !providedNames.has(nombre));
    if (missingNames.length) {
        throw new Error(`El seed debe incluir todos los roles reservados: ${missingNames.join(', ')}.`);
    }

    for (const definition of definitions) {
        const { nombre } = definition;

        // Los permisos son una matriz controlada por la aplicación, no por los
        // valores de inserción ni por los permisos residuales del documento.
        const permisos = nombre === SYSTEM_ROLES.ADMIN ? [...ADMIN_PERMISSIONS] : [];
        const insertFields = { ...definition };
        delete insertFields.permisos;

        await RoleModel.updateOne(
            { nombre },
            {
                $set: { permisos },
                $setOnInsert: insertFields,
            },
            { upsert: true }
        );
    }
}

module.exports = ensureSystemRoles;
