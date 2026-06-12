const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/lprController');
const { protect, requireRole } = require('../middleware/authMiddleware');
const { requireBridgeSecret } = require('../middleware/bridgeMiddleware');

// SDK Bridge calls this — protected by shared secret
router.post('/ingest', requireBridgeSecret, ctrl.ingest);

// UI calls these
router.post('/preview', protect, ctrl.preview);
router.post('/preview/auto-crop', protect, ctrl.previewAutoCrop);
router.post('/preview/debug', protect, requireRole('super_admin', 'admin'), ctrl.previewDebug);
router.post('/preview/crop-debug', protect, requireRole('super_admin', 'admin'), ctrl.previewCropDebug);
router.get('/hard-samples', protect, requireRole('super_admin', 'admin'), ctrl.listHardSamples);
router.post('/capture', protect, ctrl.capture);
router.get('/stats', protect, ctrl.stats);
router.get('/',     protect, ctrl.list);
router.get('/:id',  protect, ctrl.get);

module.exports = router;
