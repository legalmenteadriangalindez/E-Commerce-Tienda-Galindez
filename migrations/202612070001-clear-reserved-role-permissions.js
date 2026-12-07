'use strict';

const { SYSTEM_ROLES } = require('../server/config/permissions');

const RESERVED_NON_ADMIN_ROLES = Object.freeze([SYSTEM_ROLES.CLIENT, SYSTEM_ROLES.DEALER]);

async function up({ db, logger }) {
    const result = await db.collection('roldbs').updateMany(
        { nombre: { $in: RESERVED_NON_ADMIN_ROLES } },
        { $set: { permisos: [] } }
    );

    logger?.log?.(
        `Permisos de Cliente y dealer limpiados: ${result.modifiedCount || 0} documento(s) actualizado(s) de ${result.matchedCount || 0} coincidente(s).`
    );
}

module.exports = {
    id: '202612070001-clear-reserved-role-permissions',
    description: 'Elimina permisos administrativos almacenados en los roles reservados Cliente y dealer.',
    up,
};
