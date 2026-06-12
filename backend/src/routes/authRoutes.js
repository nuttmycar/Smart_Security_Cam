const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

router.post('/login', ctrl.login);
router.get('/me', protect, ctrl.me);

module.exports = router;
