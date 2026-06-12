const router = require('express').Router();
const ctrl   = require('../controllers/alertController');
const { protect } = require('../middleware/authMiddleware');

router.use(protect);

router.get('/logs',              ctrl.listLogs);
router.get('/logs/unacked-count', ctrl.unacknowledgedCount);
router.patch('/logs/:id/ack',    ctrl.acknowledge);
router.post('/logs/ack-all',     ctrl.acknowledgeAll);

router.get('/rules',         ctrl.listRules);
router.post('/rules',        ctrl.createRule);
router.put('/rules/:id',     ctrl.updateRule);
router.delete('/rules/:id',  ctrl.deleteRule);

module.exports = router;
