const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/cameraController');
const { requireBridgeSecret } = require('../middleware/bridgeMiddleware');

// GET /api/internal/cameras — full camera list including passwords, for SDK bridge
router.get('/cameras', requireBridgeSecret, ctrl.listInternal);

module.exports = router;
