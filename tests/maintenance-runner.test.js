const test = require('node:test');
const assert = require('node:assert/strict');

const { runMaintenanceCycle } = require('../scripts/run-maintenance');

test('el mantenimiento ejecuta pagos, archivos, Cloudinary y correos en orden', async () => {
    const calls = [];
    const result = await runMaintenanceCycle({
        commerce: {
            runMaintenance: async () => {
                calls.push('payments');
                return { pending: 2 };
            },
        },
        media: {
            cleanup: async () => {
                calls.push('media');
                return 1;
            },
        },
        catalogMedia: {
            cleanup: async () => {
                calls.push('cloudinary');
                return {
                    scanned: 1,
                    deleted: 1,
                    retried: 0,
                    referenced: 0,
                    invalid: 0,
                };
            },
        },
        emailNotifications: {
            processPending: async () => {
                calls.push('emails');
                return 3;
            },
        },
    });

    assert.deepEqual(calls, ['payments', 'media', 'cloudinary', 'emails']);
    assert.deepEqual(result, {
        payments: { pending: 2 },
        mediaCleanup: 1,
        cloudinaryCleanup: {
            scanned: 1,
            deleted: 1,
            retried: 0,
            referenced: 0,
            invalid: 0,
        },
        emails: 3,
    });
});