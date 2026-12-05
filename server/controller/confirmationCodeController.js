const accounts = require('../business/accountService');
const sendEmail = require('../config/sendEmail');
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
exports.verificationCode = wrap(async (req, res) => {
    const email = accounts.normalizeEmail(req.body.email);
    const code = req.body.code;
    if (!email || typeof code !== 'string' || !/^\d{6}$/.test(code))
        return res.status(400).send('Correo o código inválido.');
    if (!(await accounts.verify(email, code)))
        return res.status(400).send('Código incorrecto o vencido. Solicita uno nuevo.');
    res.redirect(303, '/login');
});
exports.resendVerificationCode = wrap(async (req, res) => {
    const email = accounts.normalizeEmail(req.body.email);
    if (!email) return res.status(400).send('Correo inválido.');

    const target = '/verify-email?email=' + encodeURIComponent(email);
    const result = await accounts.resendVerification(email);

    if (!result) {
        // La respuesta no revela si la cuenta no existe, ya está verificada
        // o todavía está dentro del período de espera.
        return res.redirect(303, target + '&delivery=wait');
    }

    try {
        await sendEmail(result.user.email, result.code);
        return res.redirect(303, target + '&delivery=sent');
    } catch {
        console.error('No se pudo reenviar el correo de verificación.');
        return res.redirect(303, target + '&delivery=failed');
    }
});
