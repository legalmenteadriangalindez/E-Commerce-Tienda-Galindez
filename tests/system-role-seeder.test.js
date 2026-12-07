'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const ensureSystemRoles = require('../server/database/ensureSystemRoles');
const { ADMIN_PERMISSIONS, SYSTEM_ROLES } = require('../server/config/permissions');

test('el seed normaliza los permisos de los roles reservados aunque ya existan', async () => {
    const existingRoles = new Map([
        [
            SYSTEM_ROLES.ADMIN,
            {
                nombre: SYSTEM_ROLES.ADMIN,
                descripcion: 'Descripción de Admin existente',
                permisos: ['catalog:read'],
                activo: false,
            },
        ],
        [
            SYSTEM_ROLES.CLIENT,
            {
                nombre: SYSTEM_ROLES.CLIENT,
                descripcion: 'Descripción de Cliente existente',
                permisos: [...ADMIN_PERMISSIONS],
                activo: false,
            },
        ],
        [
            SYSTEM_ROLES.DEALER,
            {
                nombre: SYSTEM_ROLES.DEALER,
                descripcion: 'Descripción de dealer existente',
                permisos: [...ADMIN_PERMISSIONS],
                activo: false,
            },
        ],
    ]);
    const operations = [];
    const RoleModel = {
        async updateOne(filter, update, options) {
            operations.push({ filter, update, options });
            const existing = existingRoles.get(filter.nombre);

            if (existing) {
                Object.assign(existing, update.$set);
                return { matchedCount: 1, modifiedCount: 1 };
            }

            existingRoles.set(filter.nombre, {
                ...update.$setOnInsert,
                ...update.$set,
                activo: true,
            });
            return { matchedCount: 0, upsertedCount: 1 };
        },
    };

    await ensureSystemRoles(RoleModel, [
        { nombre: SYSTEM_ROLES.ADMIN },
        { nombre: SYSTEM_ROLES.CLIENT, descripcion: 'Cliente de la tienda' },
        { nombre: SYSTEM_ROLES.DEALER, descripcion: 'Distribuidor local' },
    ]);

    assert.equal(operations.length, 3);
    assert.ok(operations.every((operation) => operation.options.upsert === true));
    assert.deepEqual(existingRoles.get(SYSTEM_ROLES.ADMIN).permisos, ADMIN_PERMISSIONS);
    assert.deepEqual(existingRoles.get(SYSTEM_ROLES.CLIENT).permisos, []);
    assert.deepEqual(existingRoles.get(SYSTEM_ROLES.DEALER).permisos, []);

    assert.equal(existingRoles.get(SYSTEM_ROLES.ADMIN).descripcion, 'Descripción de Admin existente');
    assert.equal(existingRoles.get(SYSTEM_ROLES.CLIENT).descripcion, 'Descripción de Cliente existente');
    assert.equal(existingRoles.get(SYSTEM_ROLES.DEALER).descripcion, 'Descripción de dealer existente');
    assert.equal(existingRoles.get(SYSTEM_ROLES.ADMIN).activo, false);
    assert.equal(existingRoles.get(SYSTEM_ROLES.CLIENT).activo, false);
    assert.equal(existingRoles.get(SYSTEM_ROLES.DEALER).activo, false);
});

test('el seed crea roles reservados con permisos correctos', async () => {
    const createdRoles = new Map();
    const RoleModel = {
        async updateOne(filter, update, options) {
            assert.equal(options.upsert, true);
            createdRoles.set(filter.nombre, {
                ...update.$setOnInsert,
                ...update.$set,
            });
            return { matchedCount: 0, upsertedCount: 1 };
        },
    };

    await ensureSystemRoles(RoleModel, [
        { nombre: SYSTEM_ROLES.ADMIN },
        { nombre: SYSTEM_ROLES.CLIENT, descripcion: 'Cliente de la tienda' },
        { nombre: SYSTEM_ROLES.DEALER, descripcion: 'Distribuidor local' },
    ]);

    assert.deepEqual(createdRoles.get(SYSTEM_ROLES.ADMIN).permisos, ADMIN_PERMISSIONS);
    assert.deepEqual(createdRoles.get(SYSTEM_ROLES.CLIENT).permisos, []);
    assert.deepEqual(createdRoles.get(SYSTEM_ROLES.DEALER).permisos, []);
    assert.equal(createdRoles.get(SYSTEM_ROLES.CLIENT).descripcion, 'Cliente de la tienda');
    assert.equal(createdRoles.get(SYSTEM_ROLES.DEALER).descripcion, 'Distribuidor local');
});

test('el seed rechaza roles desconocidos o incompletos', async () => {
    const RoleModel = { updateOne: async () => ({}) };

    await assert.rejects(
        ensureSystemRoles(RoleModel, [
            { nombre: SYSTEM_ROLES.ADMIN },
            { nombre: SYSTEM_ROLES.CLIENT },
            { nombre: 'Operador' },
        ]),
        /no es un rol reservado/
    );

    await assert.rejects(
        ensureSystemRoles(RoleModel, [
            { nombre: SYSTEM_ROLES.ADMIN },
            { nombre: SYSTEM_ROLES.CLIENT },
        ]),
        /debe incluir todos los roles reservados/
    );
});
