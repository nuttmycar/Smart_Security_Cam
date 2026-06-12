const router = require('express').Router();
const ctrl   = require('../controllers/plateController');
const { protect } = require('../middleware/authMiddleware');

router.use(protect);

router.get('/',              ctrl.list);
router.get('/lookup/:plate', ctrl.lookup);
router.post('/',             ctrl.create);
router.put('/:id',           ctrl.update);
router.delete('/:id',        ctrl.remove);

module.exports = router;
