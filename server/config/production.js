const EXAMPLE_SECRET_PATTERN = /local-only|change-this|cambiar|example|123456789/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WOMPI_SECRET_NAMES = ['WOMPI_INTEGRITY_KEY', 'WOMPI_EVENTS_KEY'];
const SHIPPING_VARIABLES = ['SHIPPING_PRICE', 'FREE_SHIPPING_FROM'];
const CLOUDINARY_VARIABLES = [
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
];

function validateCloudinarySettings(env) {
    const configured = CLOUDINARY_VARIABLES.filter(
        (name) => typeof env[name] === 'string' && env[name].trim()
    ).length;

    if (configured !== 0 && configured !== CLOUDINARY_VARIABLES.length) {
        return [
            'Configura las tres variables de Cloudinary o déjalas todas vacías para utilizar GridFS.',
        ];
    }

    return [];
}

function isPublicHttpsOrigin(value) {
    try {
        const url = new URL(value);
        return (
            url.protocol === 'https:' &&
            url.pathname === '/' &&
            !url.search &&
            !url.hash &&
            !url.username &&
            !url.password &&
            !['localhost', '127.0.0.1'].includes(url.hostname)
        );
    } catch {
        return false;
    }
}

function validateProductionSettings(env) {
    const errors = [];

    if (EXAMPLE_SECRET_PATTERN.test(env.SESSION_SECRET || '')) {
        errors.push('Reemplaza el secreto de ejemplo por uno aleatorio.');
    }
    if (!isPublicHttpsOrigin(env.BASE_URL)) {
        errors.push('BASE_URL debe ser el origen HTTPS público, sin rutas ni parámetros.');
    }
    if (!env.BREVO_API_KEY || !EMAIL_PATTERN.test(env.EMAIL_USER || '')) {
        errors.push('Configura BREVO_API_KEY y EMAIL_USER para verificar las cuentas.');
    }

    return errors;
}

function validatePaymentSettings(env) {
    const errors = [];
    const allowedEnvironments = ['sandbox', 'production'];

    if (!allowedEnvironments.includes(env.WOMPI_ENV)) {
        errors.push('Configura WOMPI_ENV=sandbox o production.');
    }

    const mode = env.WOMPI_ENV === 'production' ? 'prod' : 'test';
    const keyPrefixes = {
        WOMPI_PUBLIC_KEY: `pub_${mode}_`,
        WOMPI_PRIVATE_KEY: `prv_${mode}_`,
        WOMPI_INTEGRITY_KEY: `${mode}_integrity_`,
        WOMPI_EVENTS_KEY: `${mode}_events_`,
    };

    for (const [name, prefix] of Object.entries(keyPrefixes)) {
        const value = typeof env[name] === 'string' ? env[name] : '';
        if (WOMPI_SECRET_NAMES.includes(name) && !value) {
            errors.push(`Falta ${name}.`);
        } else if (!value.startsWith(prefix)) {
            errors.push(`${name} no coincide con WOMPI_ENV.`);
        }
    }

    return errors;
}

function validateShippingSettings(env) {
    const errors = [];

    for (const name of SHIPPING_VARIABLES) {
        if (env[name] !== undefined && (!/^\d+(\.\d{1,2})?$/.test(env[name]) || Number(env[name]) > 100000000)) {
            errors.push(`${name} debe ser un importe válido en COP.`);
        }
    }

    return errors;
}

function validateEnvironment(env = process.env) {
    const errors = [];

    if (!env.MONGO_URI || !/^mongodb(\+srv)?:\/\//.test(env.MONGO_URI)) {
        errors.push('Falta una MONGO_URI válida.');
    }
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
        errors.push('SESSION_SECRET debe tener al menos 32 caracteres.');
    }
    if (env.NODE_ENV === 'production') {
        errors.push(...validateProductionSettings(env));
    }
    if (env.MFA_ENCRYPTION_KEY && Buffer.byteLength(env.MFA_ENCRYPTION_KEY, 'utf8') < 32) {
        errors.push('MFA_ENCRYPTION_KEY debe tener al menos 32 bytes.');
    }
    if (env.NODE_ENV === 'production' && env.MFA_ENCRYPTION_KEY && EXAMPLE_SECRET_PATTERN.test(env.MFA_ENCRYPTION_KEY)) {
        errors.push('Reemplaza MFA_ENCRYPTION_KEY por un secreto aleatorio.');
    }
    if (env.PAYMENTS_ENABLED === 'true' && env.WOMPI_CHECKOUT_ENABLED === 'true') {
        errors.push(...validatePaymentSettings(env));
    }
    errors.push(...validateShippingSettings(env));
    errors.push(...validateCloudinarySettings(env));

    return errors;
}

module.exports = { validateEnvironment };
