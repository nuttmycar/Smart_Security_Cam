const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/detectionController');
const { protect, requireRole } = require('../middleware/authMiddleware');
const { requireBridgeSecret } = require('../middleware/bridgeMiddleware');

router.post('/ingest', requireBridgeSecret, ctrl.ingest);
router.get('/stats', protect, ctrl.stats);
router.get('/', protect, ctrl.list);
router.get('/:id', protect, ctrl.get);
router.put('/:id', protect, ctrl.update);
router.delete('/bulk', protect, requireRole('super_admin', 'admin'), ctrl.bulkDelete);
router.delete('/:id', protect, requireRole('super_admin', 'admin'), ctrl.remove);

module.exports = router;