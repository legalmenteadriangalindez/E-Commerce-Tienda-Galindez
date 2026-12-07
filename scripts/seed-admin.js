const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const Role = require('../server/model/rol');
const User = require('../server/model/user');
const accounts = require('../server/business/accountService');
const { SYSTEM_ROLES } = require('../server/config/permissions');
const ensureSystemRoles = require('../server/database/ensureSystemRoles');
const { runMigrations } = require('../server/database/migrationRunner');
async function main() {
    const email = accounts.normalizeEmail(process.env.INITIAL_ADMIN_EMAIL);
    const password = process.env.INITIAL_ADMIN_PASSWORD;
    if (!email || !accounts.validPassword(password))
        throw new Error(
            'Configura INITIAL_ADMIN_EMAIL e INITIAL_ADMIN_PASSWORD (mínimo 12 caracteres, máximo 72 bytes).'
        );
    await require('../server/database/connection')();
    try {
        await runMigrations({ db: mongoose.connection.db });
        await ensureSystemRoles(Role, [
            { nombre: SYSTEM_ROLES.ADMIN },
            { nombre: SYSTEM_ROLES.CLIENT },
            { nombre: SYSTEM_ROLES.DEALER },
        ]);
        const existing = await User.findOne(accounts.emailFilter(email)).populate('rol', 'nombre');
        if (existing) {
            if (existing.rol?.nombre !== SYSTEM_ROLES.ADMIN)
                throw new Error('El correo ya pertenece a otra cuenta. No se modificó su rol.');
            console.log('El administrador ya existe; no se cambió su contraseña ni su estado.');
            return;
        }
        const role = await Role.findOne({ nombre: SYSTEM_ROLES.ADMIN });
        await User.create({
            nombre: 'Administrador',
            email,
            password: await bcrypt.hash(password, 12),
            telefono: 'Por completar',
            direccion: 'Por completar',
            verified: true,
            estado: 'Activo',
            rol: role._id,
        });
        console.log('Cuenta Admin creada. Elimina INITIAL_ADMIN_PASSWORD de la configuración y completa su perfil.');
    } finally {
        await mongoose.disconnect();
    }
}
main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
