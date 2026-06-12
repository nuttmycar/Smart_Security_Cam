const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/settingsController');
const { protect, requireRole } = require('../middleware/authMiddleware');

router.use(protect);
router.get('/departments', ctrl.getDepartments);
router.put('/departments', requireRole('super_admin', 'admin'), ctrl.updateDepartments);
router.get('/face', ctrl.getFaceSettings);
router.put('/face', requireRole('super_admin', 'admin'), ctrl.updateFaceSettings);
router.get('/notifications', ctrl.getNotificationSettings);
router.put('/notifications', requireRole('super_admin', 'admin'), ctrl.updateNotificationSettings);
router.post('/regression/quick', requireRole('super_admin', 'admin'), ctrl.runQuickRegression);

module.exports = router;
