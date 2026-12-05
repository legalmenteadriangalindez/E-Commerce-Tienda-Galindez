const sendEmail = require('../config/sendEmail');
const accounts = require('../business/accountService');
const { hasPermission } = require('../config/authorization');
const { PERMISSIONS: P } = require('../config/permissions');
const authSession = require('../http/authSession');
const { parse } = require('../business/errors');
const schemas = require('../validation/schemas');

// LOGIN

exports.login = async (req, res) => {
    try {
        const { email, password } = req.body || {};
        const rememberMe = req.body?.rememberMe === 'true' || req.body?.rememberMe === true;

        if (
            typeof email !== 'string' ||
            typeof password !== 'string' ||
            Buffer.byteLength(password, 'utf8') > 72 ||
            !accounts.normalizeEmail(email)
        ) {
            return res.status(400).send('Correo y contraseña requeridos');
        }

        const usuario = await accounts.authenticate(email, password);

        // Respuesta genérica para evitar revelar
        // información sobre cuentas existentes
        if (!usuario || usuario.estado !== 'Activo' || !usuario.rol?.nombre) {
            const rateLimited = await req.recordLoginFailure?.();
            return rateLimited
                ? res
                      .status(429)
                      .send('Demasiados intentos de inicio de sesión. Espera unos minutos e inténtalo de nuevo.')
                : res.status(401).send('Credenciales inválidas');
        }

        // Una autenticación correcta reinicia los fallos acumulados para esta cuenta.
        try {
            await req.clearLoginAccountLimit?.();
        } catch (error) {
            console.error('No se pudo reiniciar el contador de login:', error.message);
        }

        // Solo permitir el acceso después de verificar el correo.
        if (usuario.verified !== true) {
            return res.redirect(`/verify-email?email=${encodeURIComponent(usuario.email)}`);
        }

        // El personal administrativo completa un segundo factor antes de
        // recibir una sesión con permisos del panel. Clientes y repartidores
        // conservan el flujo de acceso actual.
        if (hasPermission(usuario, P.ADMIN_ACCESS)) {
            await authSession.beginAdminMfaChallenge(req, usuario, rememberMe);
            return res.redirect(
                usuario.mfaEnabled && usuario.mfaSecretEncrypted ? '/admin/mfa/verify' : '/admin/mfa/setup'
            );
        }

        await authSession.establishAuthenticatedSession(req, usuario, { rememberMe });
        return res.redirect(authSession.redirectAfterLogin(usuario));
    } catch (error) {
        console.error('Error en login:', error.message);

        return res.status(500).send('No se pudo iniciar sesión');
    }
};

// LOGOUT

exports.logout = (req, res) => {
    if (!req.session) {
        return res.redirect('/login');
    }

    req.session.destroy((error) => {
        if (error) {
            return res.status(500).send('No se pudo cerrar sesión');
        }

        res.clearCookie('tienda.sid');

        return res.redirect('/login');
    });
};

// ======================= REGISTER =======================
exports.register = async (req, res, next) => {
    try {
        const body = parse(schemas.register, req.body);
        const data = {};
        for (const field of [
            'nombre',
            'telefono',
            'cedula',
            'direccion',
            'genero',
            'barrio',
            'ciudad',
            'puntoReferencia',
        ]) {
            if (body[field] !== undefined) data[field] = body[field];
        }
        if (!data.ciudad) delete data.ciudad;
        const email = accounts.normalizeEmail(body.email);
        if (!email || !accounts.validPassword(body.password)) {
            return res
                .status(400)
                .send('Revisa el correo y usa una contraseña de al menos 12 caracteres y máximo 72 bytes.');
        }
        const target = '/verify-email?email=' + encodeURIComponent(email);
        const registration = await accounts.register({ data, email, password: body.password });
        if (!registration.available) return res.status(503).send('El registro todavía no está disponible.');

        if (registration.existing) {
            // Solo la persona que conoce la contraseña puede recuperar una cuenta pendiente.
            const existingUser = await accounts.authenticate(email, body.password);
            if (!existingUser || existingUser.verified === true) {
                return res.redirect(303, '/login');
            }

            const pendingRegistration = await accounts.resendVerification(email);
            if (!pendingRegistration) {
                return res.redirect(303, target + '&delivery=wait');
            }

            try {
                await sendEmail(pendingRegistration.user.email, pendingRegistration.code);
            } catch {
                console.error('No se pudo reenviar el correo de verificación de una cuenta pendiente.');
                return res.redirect(303, target + '&delivery=failed');
            }

            return res.redirect(303, target + '&delivery=sent');
        }

        try {
            await sendEmail(registration.email, registration.code);
        } catch {
            console.error('No se pudo enviar el correo de verificación de la nueva cuenta.');
            return res.redirect(303, target + '&delivery=failed');
        }

        return res.redirect(303, target + '&delivery=sent');
    } catch (error) {
        if (error.code === 11000) return res.redirect(303, '/login');
        next(error);
    }
};
