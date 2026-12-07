const express = require('express');
const router = express.Router();
const ctrl = require('../Controllers/attendanceController');
const { requireRole } = require('../Middleware/requireRole');

const STAFF = ['managing_director', 'construction_accountant', 'construction_coordinator'];

// Roles also in policies.json. HOD may read their week and record days; scope is enforced in the controller.
// NOTE: specific paths BEFORE /:crewMemberId/:date.
router.get('/summary', requireRole(...STAFF, 'guest'), ctrl.getSummary);
router.get('/export',  requireRole(...STAFF), ctrl.exportWeek);
router.get('/',        requireRole(...STAFF, 'guest', 'hod'), ctrl.getWeek);
router.put('/:crewMemberId/:date', requireRole(...STAFF, 'hod'), ctrl.upsertDay);

module.exports = router;
