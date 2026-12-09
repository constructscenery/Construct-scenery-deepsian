const express = require('express');
const router = express.Router();
const ctrl = require('../Controllers/scanController');
const { requireRole } = require('../Middleware/requireRole');

// Roles in policies.json ('GET /api/scan/:code').
// Before '/:code'. Office roles only (policies.json + here).
router.get('/next-code', requireRole('managing_director', 'construction_accountant', 'construction_coordinator'), ctrl.nextCode);
router.get('/:code', ctrl.lookup);

module.exports = router;
