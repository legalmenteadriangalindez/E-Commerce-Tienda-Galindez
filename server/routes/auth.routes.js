const express = require('express');
const router = express.Router();

const authController = require('../controller/authController');
const authPageController = require('../controller/pages/renderLoginLogout');
const confirmationCodeController = require('../controller/confirmationCodeController');
const verificationPageController = require('../controller/pages/renderVerificationCode');
const categoriasMiddleware = require('../middleware/categoriasMiddleware');
const {
    loginLimiter,
    registrationLimiter,
    verificationLimiter,
    resendLimiter,
    passwordChangeLimiter,
    adminMfaLimiter,
} = require('../middleware/rateLimit');
const { validate } = require('../middleware/validateRequest');
const schemas = require('../validation/schemas');
const { isLogged } = require('../middleware/auth');
const changePassword = require('../controller/changePasswordController');
const adminMfaController = require('../controller/adminMfaController');

router.post('/login', loginLimiter, validate(schemas.login), authController.login);
router.get('/login', authPageController.login);
router.post('/logout', authController.logout);
router.get('/logout', (req, res) => res.status(405).set('Allow', 'POST').send('Usa el formulario para cerrar sesión'));

router.get('/register', (req, res) => res.render('client/auth/register'));
router.post('/register', registrationLimiter, validate(schemas.register), authController.register);
router.post(
    '/verify-email',
    verificationLimiter,
    validate(schemas.verification),
    confirmationCodeController.verificationCode
);
router.post(
    '/resend-verification-code',
    resendLimiter,
    validate(schemas.verification.pick({ email: true })),
    confirmationCodeController.resendVerificationCode
);
router.get('/verify-email', verificationPageController.renderVerificationCode);
const resetPassword = require('../controller/passwordResetController');
router.get('/forgot-password', categoriasMiddleware, resetPassword.requestForm);
router.post(
    '/forgot-password',
    resendLimiter,
    validate(schemas.forgotPassword),
    categoriasMiddleware,
    resetPassword.request
);
router.get('/reset-password', categoriasMiddleware, resetPassword.resetForm);
router.post('/reset-password', verificationLimiter, validate(schemas.resetPassword), resetPassword.reset);
router.get('/change-password', isLogged, categoriasMiddleware, changePassword.form);
router.post('/change-password', isLogged, passwordChangeLimiter, categoriasMiddleware, changePassword.change);
router.get('/admin/mfa/setup', adminMfaController.renderSetup);
router.post(
    '/admin/mfa/setup',
    adminMfaLimiter,
    validate(schemas.adminMfaSetup),
    adminMfaController.setup
);
router.get('/admin/mfa/verify', adminMfaController.renderVerify);
router.post(
    '/admin/mfa/verify',
    adminMfaLimiter,
    validate(schemas.adminMfaVerify),
    adminMfaController.verify
);
router.get('/admin/mfa/recovery-codes', isLogged, adminMfaController.recoveryCodes);
module.exports = router;
