const express = require('express');
const router = express.Router();
const ctrl = require('../Controllers/scanController');

// Roles in policies.json ('GET /api/scan/:code').
router.get('/:code', ctrl.lookup);

module.exports = router;
