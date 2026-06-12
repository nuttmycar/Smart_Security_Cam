const router = require('express').Router();
const ctrl   = require('../controllers/locationController');
const { protect } = require('../middleware/authMiddleware');

router.use(protect);

router.get('/',       ctrl.list);
router.post('/',      ctrl.create);
router.put('/:id',    ctrl.update);
router.delete('/:id', ctrl.remove);

module.exports = router;
