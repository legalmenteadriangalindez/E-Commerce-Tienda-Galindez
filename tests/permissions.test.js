const test = require('node:test');
const assert = require('node:assert/strict');

const {
    PERMISSIONS: P,
    ALL_PERMISSIONS,
    ADMIN_PERMISSIONS,
    SYSTEM_ROLES,
    normalizePermissions,
    expandPermissions,
} = require('../server/config/permissions');
const auth = require('../server/middleware/auth');
const ensureSystemRoles = require('../server/database/ensureSystemRoles');

test('normaliza permisos, elimina duplicados y descarta valores desconocidos', () => {
    assert.deepEqual(normalizePermissions([P.CATALOG_READ, P.CATALOG_READ, 'inventado']), [P.CATALOG_READ]);
});

test('Admin recibe todos los permisos administrativos aunque su matriz guardada esté incompleta', () => {
    const permissions = auth.permissionsForRole({ nombre: 'Admin', permisos: [P.FINANCE_READ] });
    assert.deepEqual(permissions, ADMIN_PERMISSIONS);
    assert.equal(auth.hasPermission({ rol: { nombre: 'Admin', permisos: [] } }, P.USERS_MANAGE), true);
    assert.equal(auth.hasPermission({ rol: { nombre: 'Admin', permisos: [] } }, P.ROLES_MANAGE), true);
    assert.deepEqual(ADMIN_PERMISSIONS, ALL_PERMISSIONS);
});

test('los seeds normalizan permisos de roles reservados que ya existen', async () => {
    const storedRoles = {
        [SYSTEM_ROLES.ADMIN]: {
            permisos: [P.CATALOG_READ],
            descripcion: 'Admin original',
            activo: false,
        },
        [SYSTEM_ROLES.CLIENT]: {
            permisos: [...ALL_PERMISSIONS],
            descripcion: 'Cliente original',
            activo: false,
        },
        [SYSTEM_ROLES.DEALER]: {
            permisos: [...ALL_PERMISSIONS],
            descripcion: 'Dealer original',
            activo: false,
        },
    };
    const RoleModel = {
        async updateOne(filter, update, options) {
            assert.equal(options.upsert, true);
            assert.deepEqual(Object.keys(update.$set), ['permisos']);
            Object.assign(storedRoles[filter.nombre], update.$set);
            return { matchedCount: 1, modifiedCount: 1 };
        },
    };

    await ensureSystemRoles(RoleModel, [
        { nombre: SYSTEM_ROLES.ADMIN },
        { nombre: SYSTEM_ROLES.CLIENT },
        { nombre: SYSTEM_ROLES.DEALER },
    ]);

    assert.deepEqual(storedRoles[SYSTEM_ROLES.ADMIN].permisos, ADMIN_PERMISSIONS);
    assert.deepEqual(storedRoles[SYSTEM_ROLES.CLIENT].permisos, []);
    assert.deepEqual(storedRoles[SYSTEM_ROLES.DEALER].permisos, []);
    assert.equal(storedRoles[SYSTEM_ROLES.ADMIN].descripcion, 'Admin original');
    assert.equal(storedRoles[SYSTEM_ROLES.CLIENT].descripcion, 'Cliente original');
    assert.equal(storedRoles[SYSTEM_ROLES.DEALER].descripcion, 'Dealer original');
    assert.equal(storedRoles[SYSTEM_ROLES.ADMIN].activo, false);
    assert.equal(storedRoles[SYSTEM_ROLES.CLIENT].activo, false);
    assert.equal(storedRoles[SYSTEM_ROLES.DEALER].activo, false);
});

test('los seeds crean los roles reservados con la matriz canónica', async () => {
    const createdRoles = {};
    const RoleModel = {
        async updateOne(filter, update, options) {
            assert.equal(options.upsert, true);
            createdRoles[filter.nombre] = { ...update.$setOnInsert, ...update.$set };
            return { matchedCount: 0, upsertedCount: 1 };
        },
    };

    await ensureSystemRoles(RoleModel, [
        { nombre: SYSTEM_ROLES.ADMIN },
        { nombre: SYSTEM_ROLES.CLIENT },
        { nombre: SYSTEM_ROLES.DEALER },
    ]);

    assert.deepEqual(createdRoles[SYSTEM_ROLES.ADMIN].permisos, ADMIN_PERMISSIONS);
    assert.deepEqual(createdRoles[SYSTEM_ROLES.CLIENT].permisos, []);
    assert.deepEqual(createdRoles[SYSTEM_ROLES.DEALER].permisos, []);
});

test('Cliente y dealer nunca reciben permisos aunque MongoDB guarde permisos administrativos', () => {
    for (const nombre of [SYSTEM_ROLES.CLIENT, SYSTEM_ROLES.DEALER]) {
        const role = { nombre, permisos: [...ALL_PERMISSIONS] };
        const user = { rol: role };

        assert.deepEqual(auth.permissionsForRole(role), [], `El rol ${nombre} debe quedar sin permisos efectivos`);

        for (const permission of ALL_PERMISSIONS) {
            assert.equal(
                auth.hasPermission(user, permission),
                false,
                `El rol ${nombre} no debe recibir el permiso ${permission}`
            );
        }
    }
});

test('un rol personalizado solo puede usar los módulos seleccionados', () => {
    const role = { nombre: 'Inventario', permisos: [P.ADMIN_ACCESS, P.CATALOG_WRITE, P.INVENTORY_READ] };
    assert.deepEqual(expandPermissions(role.permisos), [
        P.ADMIN_ACCESS,
        P.CATALOG_WRITE,
        P.INVENTORY_READ,
        P.CATALOG_READ,
    ]);
    assert.equal(auth.hasPermission({ rol: role }, P.CATALOG_READ), true);
    assert.equal(auth.hasPermission({ rol: role }, P.PAYMENTS_MANAGE), false);
});

test('la selección explícita de un rol coincide con sus permisos efectivos', () => {
    const selected = [P.ADMIN_ACCESS, P.CATALOG_READ, P.ROLES_MANAGE];
    const role = { nombre: 'Auditor', permisos: selected };
    assert.deepEqual(auth.permissionsForRole(role), selected);
    assert.equal(auth.hasPermission({ rol: role }, P.CATALOG_READ), true);
    assert.equal(auth.hasPermission({ rol: role }, P.SALES_READ), false);
});

test('un permiso administrativo sin acceso al panel no autoriza una ruta', () => {
    const role = { nombre: 'Integración', permisos: [P.CATALOG_READ] };
    assert.equal(auth.hasPermission({ rol: role }, P.CATALOG_READ), false);
});
