const express = require('express');
const router = express.Router();
const multer = require('multer');
const ctrl = require('../Controllers/safetyHealthController');
const { requireRole } = require('../Middleware/requireRole');

const ALL_ROLES = ['managing_director', 'construction_accountant', 'construction_coordinator'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = file.mimetype === 'application/pdf' || file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || file.mimetype === 'application/msword';
    cb(allowed ? null : new Error('Only PDF or Word documents are allowed'), allowed);
  },
});

// Files attached to an H&S email (not stored): PDF, Word or images, up to 10 files.
const EMAIL_ATTACHMENT_TYPES = new Set([
  'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg', 'image/png',
]);
const emailUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    const allowed = EMAIL_ATTACHMENT_TYPES.has(file.mimetype);
    cb(allowed ? null : new Error(`"${file.originalname}" is not a PDF, Word document or image`), allowed);
  },
});
const emailFiles = (req, res, next) => emailUpload.array('files', 10)(req, res, err => (err ? res.status(400).json({ error: err.message }) : next()));

router.get('/', ctrl.listDocuments);
router.post('/email', requireRole(...ALL_ROLES), emailFiles, ctrl.emailDocuments);
router.get('/:id/download', ctrl.downloadDocument);
router.post('/upload', upload.single('file'), ctrl.uploadDocument);
router.put('/:id', upload.single('file'), requireRole(...ALL_ROLES), ctrl.replaceDocument);
router.delete('/:id', requireRole(...ALL_ROLES), ctrl.deleteDocument);

module.exports = router;
