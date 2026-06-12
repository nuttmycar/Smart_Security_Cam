const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/faceController');
const { protect } = require('../middleware/authMiddleware');
const { requireBridgeSecret } = require('../middleware/bridgeMiddleware');

// Ingest from SDK-bridge — protected by shared secret
router.post('/ingest', requireBridgeSecret, ctrl.ingest);

// Face events
router.get('/stats',  protect, ctrl.stats);
router.get('/chart',  protect, ctrl.chartData);
router.get('/',       protect, ctrl.list);
router.post('/search/by-image', protect, ctrl.searchByImage);

// Persons registry
router.get('/persons/next-id', protect, ctrl.nextPersonId);
router.get('/persons',      protect, ctrl.listPersons);
router.post('/persons',     protect, ctrl.createPerson);
router.post('/persons/bulk', protect, ctrl.bulkCreatePersons);
router.put('/persons/:id',  protect, ctrl.updatePerson);
router.delete('/persons/:id', protect, ctrl.deletePerson);

router.get('/:id',    protect, ctrl.get);

module.exports = router;
