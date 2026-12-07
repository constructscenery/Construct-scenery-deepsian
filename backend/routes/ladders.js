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
// (Warren, 3 Dec 2026): MD and Construction Coordinator only — also restricted in policies.json.
router.get('/:id/events', laddersController.getLadderEvents);
router.post('/:id/inspections', laddersController.recordInspection);
router.post('/:id/clear', requireRole('managing_director', 'construction_coordinator'), laddersController.returnToService);

module.exports = router;
