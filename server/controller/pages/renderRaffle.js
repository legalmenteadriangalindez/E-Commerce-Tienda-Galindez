const raffle = require('../../business/raffleService');
const catalogPagination = require('../../services/catalogPagination');

function logRaffle(event, req, extra = {}) {
    console.info(
        JSON.stringify({
            event,
            requestId: req.requestId,
            method: req.method,
            path: req.path,
            fields: req.body && typeof req.body === 'object' ? Object.keys(req.body) : [],
            filePresent: Boolean(req.file),
            fileMimeType: req.file?.mimetype || undefined,
            fileSize: Number.isFinite(req.file?.size) ? req.file.size : undefined,
            ...extra,
        })
    );
}

exports.publicIndex = async (req, res, next) => {
    try {
        const publicRaffle = await raffle.publicConfig();
        const user = req.usuarioActual || req.session.user;
        const entryLimit = 25;
        const requestedPage = Math.max(1, Math.min(Number.parseInt(req.query.page, 10) || 1, 100000));
        const entryTotal = user ? await raffle.countEntriesForUser(user._id) : 0;
        const entryPages = Math.max(1, Math.ceil(entryTotal / entryLimit));
        const entryPage = Math.min(requestedPage, entryPages);
        const entries = user ? await raffle.entriesForUser(user._id, null, entryPage, entryLimit) : [];
        return res.render('client/raffle/index', {
            raffle: publicRaffle,
            totalEntries: publicRaffle ? await raffle.countEntries(publicRaffle._id) : 0,
            entries,
            entryTotal,
            entryPage,
            entryPages,
            user,
        });
    } catch (error) {
        return next(error);
    }
};

exports.adminIndex = async (req, res, next) => {
    try {
        const data = await raffle.adminData(req.query);
        data.pagination = catalogPagination.buildPagination(req, data.pagination);
        const raffleNotice = req.session.raffleNotice || '';
        delete req.session.raffleNotice;
        const renderPage = () => res.render('admin/raffle/manage', { ...data, raffleNotice });

        // El token CSRF se crea antes de llegar a esta ruta. Guardar la sesión
        // explícitamente evita que Render entregue el formulario antes de que
        // connect-mongo haya persistido el token que luego validará Multer.
        if (typeof req.session.save !== 'function') return renderPage();

        return req.session.save((error) => {
            if (error) {
                console.error(
                    JSON.stringify({
                        event: 'raffle_form_session_save_error',
                        requestId: req.requestId,
                        type: error.name,
                        code: error.code,
                    })
                );
                return next(error);
            }
            console.info(
                JSON.stringify({
                    event: 'raffle_form_session_saved',
                    requestId: req.requestId,
                    path: req.path,
                    csrfTokenPresent: Boolean(req.session.csrfToken),
                })
            );
            return renderPage();
        });
    } catch (error) {
        return next(error);
    }
};

exports.update = async (req, res, next) => {
    try {
        logRaffle('raffle_update_received', req);
        await raffle.updateConfig(req.body, req.file);
        req.session.raffleNotice = 'Configuración de la rifa guardada.';
        logRaffle('raffle_update_succeeded', req);
        return res.redirect(303, '/admin/raffle');
    } catch (error) {
        return next(error);
    }
};

exports.draw = async (req, res, next) => {
    try {
        if (req.body.confirmar !== 'si') throw new Error('Confirma el sorteo antes de continuar.');
        await raffle.drawWinner();
        req.session.raffleNotice = 'Ganador seleccionado. La rifa se desactivó para evitar nuevas participaciones.';
        return res.redirect(303, '/admin/raffle');
    } catch (error) {
        return next(error);
    }
};

exports.reset = async (req, res, next) => {
    try {
        if (req.body.confirmar !== 'si') throw new Error('Confirma el reinicio antes de continuar.');
        await raffle.resetRaffle();
        req.session.raffleNotice = 'Nueva ronda creada. Las participaciones anteriores se conservaron en el historial.';
        return res.redirect(303, '/admin/raffle');
    } catch (error) {
        return next(error);
    }
};
