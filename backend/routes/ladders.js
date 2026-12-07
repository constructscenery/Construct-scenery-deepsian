const express = require('express');
const router = express.Router();
const laddersController = require('../Controllers/laddersController');
const { requireRole } = require('../Middleware/requireRole');

router.get('/', laddersController.getLadders);
router.get('/:id', laddersController.getLadderById);
router.post('/', laddersController.createLadder);
router.put('/:id', laddersController.updateLadder);
router.patch('/:id', laddersController.updateLadder);
router.delete('/:id', laddersController.deleteLadder);
router.patch('/:id/restore', laddersController.restoreLadder);

// Inspections & clearance (barcode spec). Returning a ladder to service is a separate permission
// (Warren, 8 Dec 2026): MD, Accountant and Coordinator (Ben & Sian) — guests can't. Also in policies.json.
router.get('/:id/events', laddersController.getLadderEvents);
router.post('/:id/inspections', laddersController.recordInspection);
router.post('/:id/clear', requireRole('managing_director', 'construction_accountant', 'construction_coordinator'), laddersController.returnToService);

module.exports = router;
