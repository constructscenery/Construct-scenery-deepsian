const express = require('express');
const router = express.Router();
const assetsPlantController = require('../Controllers/assetsPlantController');
const docsCtrl = require('../Controllers/attachedDocumentsController').assets;
const { upload } = require('../Middleware/upload');

// Uses the roles defined in policies.json under '/assets-plant'
// NOTE: /locations BEFORE /:id so it isn't matched as an id.
router.get('/locations', assetsPlantController.getLocations);
router.post('/locations', assetsPlantController.createLocation);
router.patch('/locations/:locationId', assetsPlantController.updateLocation);
router.get('/', assetsPlantController.getAssets);
router.get('/:id', assetsPlantController.getAssetById);
router.post('/', assetsPlantController.createAsset);
router.put('/:id', assetsPlantController.updateAsset);
router.delete('/:id', assetsPlantController.deleteAsset);

// Barcode tracking: scanner moves + history
router.post('/:id/move', assetsPlantController.moveAsset);
router.post('/:id/barcode', assetsPlantController.generateBarcode); // assigns the next CS-nnnnnn when the asset has none
router.get('/:id/movements', assetsPlantController.getMovements);

// Image thumbnail
router.get('/:id/image', assetsPlantController.viewImage);
router.post('/:id/image', upload.single('image'), assetsPlantController.uploadImage);
router.delete('/:id/image', assetsPlantController.deleteImage);

// Documents (receipts, service certificates)
router.get('/:id/documents', docsCtrl.list);
router.post('/:id/documents', upload.single('file'), docsCtrl.upload);
router.get('/:id/documents/:docId/view', docsCtrl.view);
router.delete('/:id/documents/:docId', docsCtrl.delete);

module.exports = router;
