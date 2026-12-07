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
