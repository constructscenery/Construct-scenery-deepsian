const express    = require('express');
const router     = express.Router();
const multer     = require('multer');
const ctrl         = require('../Controllers/crewController');
const requestsCtrl = require('../Controllers/crewRequestsController');
const freelancersCtrl = require('../Controllers/freelancersController');
const freelancerDocuments = require('../Controllers/attachedDocumentsController').freelancers;
const { upload }   = require('../Middleware/upload');
const { requireRole } = require('../Middleware/requireRole');

const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const ALL_ROLES = ['managing_director', 'construction_accountant', 'construction_coordinator'];

const roleContactsCtrl = require('../Controllers/crewRoleContactsController');
const roleContactDocuments = require('../Controllers/attachedDocumentsController').role_contacts;

router.get('/freelancers', requireRole(...ALL_ROLES), freelancersCtrl.listFreelancers);
router.get('/freelancers/:id/documents', requireRole(...ALL_ROLES), freelancerDocuments.list);
router.post('/freelancers/:id/documents', requireRole(...ALL_ROLES), upload.single('file'), freelancerDocuments.upload);
router.get('/freelancers/:id/documents/:docId/view', requireRole(...ALL_ROLES), freelancerDocuments.view);
router.delete('/freelancers/:id/documents/:docId', requireRole(...ALL_ROLES), freelancerDocuments.delete);
router.post('/freelancers', requireRole(...ALL_ROLES), freelancersCtrl.createFreelancer);
router.patch('/freelancers/:id', requireRole(...ALL_ROLES), freelancersCtrl.updateFreelancer);
router.delete('/freelancers/:id', requireRole(...ALL_ROLES), freelancersCtrl.deleteFreelancer);

// ── Role Contacts (DESIGNER, SUPV. ART, ART DIR., FIN. CONTROL, PRODUCER, UPM, LINE PROD)
router.get('/role-contacts', requireRole(...ALL_ROLES), roleContactsCtrl.listRoleContacts);
router.get('/role-contacts/:id', requireRole(...ALL_ROLES), roleContactsCtrl.getRoleContactById);
router.get('/role-contacts/:id/documents', requireRole(...ALL_ROLES), roleContactDocuments.list);
router.post('/role-contacts/:id/documents', requireRole(...ALL_ROLES), upload.single('file'), roleContactDocuments.upload);
router.get('/role-contacts/:id/documents/:docId/view', requireRole(...ALL_ROLES), roleContactDocuments.view);
router.delete('/role-contacts/:id/documents/:docId', requireRole(...ALL_ROLES), roleContactDocuments.delete);
router.post('/role-contacts', requireRole(...ALL_ROLES), roleContactsCtrl.createRoleContact);
router.put('/role-contacts/:id', requireRole(...ALL_ROLES), roleContactsCtrl.updateRoleContact);
router.patch('/role-contacts/:id', requireRole(...ALL_ROLES), roleContactsCtrl.updateRoleContact);
router.delete('/role-contacts/:id', requireRole(...ALL_ROLES), roleContactsCtrl.deleteRoleContact);

// ── Registration Requests & Invites (specific paths before /:id) ──────────────
router.post('/send-invite',            requireRole(...ALL_ROLES), requestsCtrl.sendInvite);
router.get('/requests',                requireRole(...ALL_ROLES), requestsCtrl.listRequests);
router.get('/requests/:id',            requireRole(...ALL_ROLES), requestsCtrl.getRequestById);
router.post('/requests/:id/approve',   requireRole(...ALL_ROLES), requestsCtrl.approveRequest);
router.post('/requests/:id/reject',    requireRole(...ALL_ROLES), requestsCtrl.rejectRequest);
router.delete('/requests/:id',         requireRole(...ALL_ROLES), requestsCtrl.deleteRequest);

// ── Import (specific paths before /:id) ───────────────────────────────────────
router.get('/import/template',                                ctrl.getImportTemplate);
router.post('/import/preview', csvUpload.single('csv'),       requireRole(...ALL_ROLES), ctrl.previewImport);
router.post('/import',         csvUpload.single('csv'),       requireRole(...ALL_ROLES), ctrl.importCSV);

router.get('/trades',                  ctrl.getTrades);
router.get('/',                        ctrl.getAllCrew);
router.post('/',                       requireRole(...ALL_ROLES), ctrl.createCrewMember);
router.get('/:id',                     ctrl.getCrewById);
router.put('/:id',                     requireRole(...ALL_ROLES), ctrl.updateCrewMember);
router.delete('/:id',                  requireRole(...ALL_ROLES), ctrl.deleteCrewMember);
router.patch('/:id/restore',           requireRole(...ALL_ROLES), ctrl.restoreCrewMember);
router.patch('/:id/availability',      requireRole(...ALL_ROLES), ctrl.updateAvailability);
router.post('/:id/documents',          upload.single('file'), requireRole(...ALL_ROLES), ctrl.addDocument);
router.delete('/:id/documents/:docId', requireRole(...ALL_ROLES), ctrl.deleteDocument);
router.post('/:id/productions',        requireRole(...ALL_ROLES), ctrl.linkToProduction);
router.delete('/:id/productions/:productionId', requireRole(...ALL_ROLES), ctrl.unlinkFromProduction);
router.get('/:id/earnings-report',      ctrl.getCrewEarningsReport);
router.post('/:id/earnings-report/send', requireRole(...ALL_ROLES), ctrl.sendCrewEarningsReport);

module.exports = router;
