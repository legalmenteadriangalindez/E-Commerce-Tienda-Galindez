const express = require('express');
const { isLogged } = require('../middleware/auth');
const controller = require('../controller/deliveryProofController');

const router = express.Router();

router.get(
    '/private-media/delivery-proof/:filename',
    isLogged,
    controller.serve
);

module.exports = router;