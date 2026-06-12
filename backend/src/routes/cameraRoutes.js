const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/cameraController');
const { protect, requireRole } = require('../middleware/authMiddleware');

router.use(protect);
router.get('/:id/live',           ctrl.liveStream);
router.get('/:id/browser-stream', ctrl.browserStream);
router.get('/',                   ctrl.list);
router.get('/:id',                ctrl.get);
router.post('/',                  requireRole('super_admin','admin'), ctrl.create);
router.put('/:id',                requireRole('super_admin','admin'), ctrl.update);
router.delete('/:id',             requireRole('super_admin'), ctrl.remove);
router.post('/:id/test',          requireRole('super_admin','admin'), ctrl.testConnection);

module.exports = router;
