exports.renderVerificationCode = (req, res) => {
    const requestedStatus = typeof req.query.delivery === 'string' ? req.query.delivery : '';
    const deliveryStatus = ['sent', 'failed', 'wait'].includes(requestedStatus) ? requestedStatus : '';

    res.render('include/_verificationCode', {
        email: typeof req.query.email === 'string' ? req.query.email : '',
        deliveryStatus,
    });
};
