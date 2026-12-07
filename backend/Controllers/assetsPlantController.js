const crypto = require('crypto');
const db = require('../config/db');
const fileStorage = require('../services/fileStorage');
const { MAX_BARCODE, UUID_RE, cleanBarcode, findBarcodeOwner, barcodeTakenMessage } = require('../services/barcodes');

const PHOTO_MIME_TYPES = ['image/jpeg', 'image/png'];
const MAX_LOCATION = 255;
const cleanText = v => String(v ?? '').trim();
const sameLocation = (a, b) => cleanText(a).toLowerCase() === cleanText(b).toLowerCase();
// The S3 key stays server-side; the UI only needs to know an image exists.
const publicAsset = ({ image_key, image_name, image_mime_type, ...rest }) => ({ ...rest, has_image: !!image_key });

/** Validates the barcode/location/last_service_date fields shared by create and update. Returns an error string or null. */
function validateTrackingFields({ barcode, location, last_service_date }) {
  if (barcode !== undefined && barcode !== null && cleanBarcode(barcode).length > MAX_BARCODE) return `Barcode must be ${MAX_BARCODE} characters or fewer`;
  if (location !== undefined && location !== null && cleanText(location).length > MAX_LOCATION) return `Location must be ${MAX_LOCATION} characters or fewer`;
  if (last_service_date && !/^\d{4}-\d{2}-\d{2}$/.test(String(last_service_date))) return 'Last service date must be YYYY-MM-DD';
  return null;
}

// GET /api/assets-plant
const getAssets = async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM assets ORDER BY purchase_date DESC NULLS LAST, created_at DESC, name ASC');
    res.json({ assets: rows.map(publicAsset) });
  } catch (err) {
    console.error('getAssets error:', err);
    res.status(500).json({ error: err.message });
  }
};

// GET /api/assets-plant/:id
const getAssetById = async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await db.query('SELECT * FROM assets WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Asset not found' });
    res.json({ asset: publicAsset(rows[0]) });
  } catch (err) {
    console.error('getAssetById error:', err);
    res.status(500).json({ error: err.message });
  }
};

// POST /api/assets-plant
const createAsset = async (req, res) => {
  // Accept both camelCase and snake_case
  const {
    name,
    category,
    description,
    make, model, serial_number, assignment_type,
    purchase_date, purchaseDate,
    cost,
    condition,
    assigned_to, assignedTo,
    maintenance_schedule, maintenanceSchedule,
    depreciation,
    notes,
    barcode, location, last_service_date,
  } = req.body;

  const resolvedPurchaseDate       = purchase_date        ?? purchaseDate;
  const resolvedAssignedTo         = assigned_to          ?? assignedTo;
  const resolvedMaintenanceSchedule = maintenance_schedule ?? maintenanceSchedule;

  if (!name) {
    return res.status(400).json({ error: 'Asset name is required' });
  }
  const invalid = validateTrackingFields({ barcode, location, last_service_date });
  if (invalid) return res.status(400).json({ error: invalid });
  const code = cleanBarcode(barcode);

  try {
    if (code) {
      const owner = await findBarcodeOwner(db, code);
      if (owner) return res.status(409).json({ error: barcodeTakenMessage(code, owner) });
    }
    const { rows } = await db.query(
      `INSERT INTO assets (
        name, category, description, make, model, serial_number, purchase_date, cost, condition, assigned_to, assignment_type,
        maintenance_schedule, depreciation, notes, barcode, location, last_service_date
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
      RETURNING *`,
      [
        name.trim(),
        category ? category.trim() : null,
        description ? description.trim() : null,
        make ? make.trim() : null,
        model ? model.trim() : null,
        serial_number ? serial_number.trim() : null,
        resolvedPurchaseDate || null,
        cost !== undefined && cost !== null ? parseFloat(cost) : null,
        condition ? condition.trim() : null,
        resolvedAssignedTo ? resolvedAssignedTo.trim() : null,
        assignment_type || 'location',
        resolvedMaintenanceSchedule ? JSON.stringify(resolvedMaintenanceSchedule) : null,
        depreciation ? JSON.stringify(depreciation) : null,
        notes ? notes.trim() : null,
        code || null,
        cleanText(location) || null,
        last_service_date || null,
      ]
    );

    res.status(201).json({ message: 'Asset created successfully', asset: publicAsset(rows[0]) });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: `Barcode ${code} is already used by another asset.` });
    console.error('createAsset error:', err);
    res.status(500).json({ error: err.message });
  }
};

// PUT /api/assets-plant/:id
const updateAsset = async (req, res) => {
  const { id } = req.params;
  // Accept both camelCase and snake_case
  const {
    name,
    category,
    description,
    make, model, serial_number, assignment_type,
    purchase_date, purchaseDate,
    cost,
    condition,
    assigned_to, assignedTo,
    maintenance_schedule, maintenanceSchedule,
    depreciation,
    notes,
    barcode, location, last_service_date,
  } = req.body;

  const resolvedPurchaseDate        = purchase_date        !== undefined ? purchase_date        : purchaseDate;
  const resolvedAssignedTo          = assigned_to          !== undefined ? assigned_to          : assignedTo;
  const resolvedMaintenanceSchedule = maintenance_schedule !== undefined ? maintenance_schedule : maintenanceSchedule;

  const invalid = validateTrackingFields({ barcode, location, last_service_date });
  if (invalid) return res.status(400).json({ error: invalid });
  const code = barcode !== undefined ? cleanBarcode(barcode) : undefined;
  const newLocation = location !== undefined ? (cleanText(location) || null) : undefined;

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: [current] } = await client.query('SELECT id, location FROM assets WHERE id = $1 FOR UPDATE', [id]);
    if (!current) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Asset not found' });
    }
    if (code) {
      const owner = await findBarcodeOwner(client, code, { assetId: id });
      if (owner) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: barcodeTakenMessage(code, owner) });
      }
    }

    const { rows } = await client.query(
      `UPDATE assets SET
        name = COALESCE($1, name),
        category = $2,
        description = $3,
        make = $4,
        model = $5,
        serial_number = $6,
        purchase_date = $7,
        cost = $8,
        condition = $9,
        assigned_to = $10,
        assignment_type = $11,
        maintenance_schedule = $12,
        depreciation = $13,
        notes = $14,
        barcode           = CASE WHEN $16::boolean THEN $17 ELSE barcode END,
        location          = CASE WHEN $18::boolean THEN $19 ELSE location END,
        last_service_date = CASE WHEN $20::boolean THEN $21::date ELSE last_service_date END,
        updated_at = NOW()
      WHERE id = $15
      RETURNING *`,
      [
        name?.trim(),
        category !== undefined ? category : undefined,
        description !== undefined ? description : undefined,
        make !== undefined ? make : undefined,
        model !== undefined ? model : undefined,
        serial_number !== undefined ? serial_number : undefined,
        resolvedPurchaseDate !== undefined ? resolvedPurchaseDate : undefined,
        cost !== undefined ? (cost !== null ? parseFloat(cost) : null) : undefined,
        condition !== undefined ? condition : undefined,
        resolvedAssignedTo !== undefined ? resolvedAssignedTo : undefined,
        assignment_type !== undefined ? assignment_type : undefined,
        resolvedMaintenanceSchedule !== undefined ? (resolvedMaintenanceSchedule ? JSON.stringify(resolvedMaintenanceSchedule) : null) : undefined,
        depreciation !== undefined ? (depreciation ? JSON.stringify(depreciation) : null) : undefined,
        notes !== undefined ? notes : undefined,
        id,
        code !== undefined, code || null,
        newLocation !== undefined, newLocation ?? null,
        last_service_date !== undefined, last_service_date || null,
      ]
    );

    // A location changed in the CMS edit form is still a movement — keep the history complete.
    if (newLocation && !sameLocation(newLocation, current.location)) {
      await client.query(
        `INSERT INTO asset_movements (asset_id, from_location, to_location, source, moved_by, moved_by_name, request_id)
         VALUES ($1, $2, $3, 'cms', $4, $5, $6)`, // AssetMovementSource.CMS
        [id, current.location, newLocation, req.user?.id || null, req.user?.full_name || null, crypto.randomUUID()]
      );
    }
    await client.query('COMMIT');
    res.json({ message: 'Asset updated successfully', asset: publicAsset(rows[0]) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') return res.status(409).json({ error: `Barcode ${code} is already used by another asset.` });
    console.error('updateAsset error:', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
};

// DELETE /api/assets-plant/:id
const deleteAsset = async (req, res) => {
  const { id } = req.params;
  try {
    const { rowCount } = await db.query('DELETE FROM assets WHERE id = $1', [id]);
    if (!rowCount) return res.status(404).json({ error: 'Asset not found' });
    res.json({ message: 'Asset deleted successfully' });
  } catch (err) {
    console.error('deleteAsset error:', err);
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/assets-plant/locations — known locations for the pick list ─────
const getLocations = async (_req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT DISTINCT BTRIM(location) AS location FROM (
         SELECT location FROM assets  WHERE location IS NOT NULL
         UNION ALL
         SELECT location FROM ladders WHERE location IS NOT NULL
       ) l WHERE BTRIM(location) <> '' ORDER BY 1`
    );
    res.json({ locations: rows.map(r => r.location) });
  } catch (err) {
    console.error('getLocations error:', err);
    res.status(500).json({ error: 'Unable to load locations' });
  }
};

// ─── POST /api/assets-plant/:id/move — move from the scanner ───────────────────
// Body: { to_location, expected_location, request_id }
// - request_id (UUID) makes a retry / double tap return the original result instead of a second move.
// - expected_location is what the operator saw; if someone moved the asset since, 409 with the new location
//   so the operator confirms again rather than silently overwriting.
const moveAsset = async (req, res) => {
  const { id } = req.params;
  const { to_location, expected_location, request_id } = req.body || {};
  const to = cleanText(to_location);
  if (!UUID_RE.test(String(id))) return res.status(400).json({ error: 'Invalid asset id' });
  if (!UUID_RE.test(String(request_id || ''))) return res.status(400).json({ error: 'request_id (UUID) is required' });
  if (!to) return res.status(400).json({ error: 'Choose a destination' });
  if (to.length > MAX_LOCATION) return res.status(400).json({ error: `Location must be ${MAX_LOCATION} characters or fewer` });

  const replay = async () => {
    const { rows: [m] } = await db.query('SELECT * FROM asset_movements WHERE request_id = $1', [request_id]);
    if (!m) return null;
    if (m.asset_id !== id) return res.status(409).json({ error: 'request_id was already used for another asset' });
    return res.json({ message: 'Asset moved', movement: m, replayed: true });
  };

  const client = await db.connect();
  let released = false;
  const done = () => { if (!released) { released = true; client.release(); } };
  try {
    await client.query('BEGIN');
    // Lock the asset FIRST: a retry that arrives while the original save is still committing waits here,
    // then finds the original movement below and is answered with it (instead of a false "moved" conflict).
    const { rows: [asset] } = await client.query('SELECT id, location FROM assets WHERE id = $1 FOR UPDATE', [id]);
    const { rows: [existing] } = await client.query('SELECT * FROM asset_movements WHERE request_id = $1', [request_id]);
    if (existing) {
      await client.query('ROLLBACK');
      done();
      return await replay();
    }
    if (!asset) {
      await client.query('ROLLBACK');
      done();
      return res.status(404).json({ error: 'Asset not found' });
    }
    if (expected_location !== undefined && !sameLocation(expected_location, asset.location)) {
      await client.query('ROLLBACK');
      done();
      return res.status(409).json({ error: 'This asset was moved by someone else. Check the new location and confirm again.', code: 'MOVED', current_location: asset.location });
    }
    if (sameLocation(to, asset.location)) {
      await client.query('ROLLBACK');
      done();
      return res.status(400).json({ error: 'The asset is already at that location' });
    }
    await client.query('UPDATE assets SET location = $1, updated_at = NOW() WHERE id = $2', [to, id]);
    const { rows: [movement] } = await client.query(
      `INSERT INTO asset_movements (asset_id, from_location, to_location, source, moved_by, moved_by_name, request_id)
       VALUES ($1, $2, $3, 'scanner', $4, $5, $6) RETURNING *`, // AssetMovementSource.SCANNER
      [id, asset.location, to, req.user?.id || null, req.user?.full_name || null, request_id]
    );
    await client.query('COMMIT');
    done();
    res.json({ message: 'Asset moved', movement, replayed: false });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    done();
    if (err.code === '23505') { const r = await replay(); if (r) return r; } // concurrent retry with the same request_id
    console.error('moveAsset error:', err);
    if (!res.headersSent) res.status(500).json({ error: 'Move not saved. Check the connection and try again.' });
  }
};

// ─── GET /api/assets-plant/:id/movements ───────────────────────────────────────
const getMovements = async (req, res) => {
  if (!UUID_RE.test(String(req.params.id))) return res.status(400).json({ error: 'Invalid asset id' });
  try {
    const { rows } = await db.query(
      `SELECT id, from_location, to_location, source, moved_by_name, moved_at
       FROM asset_movements WHERE asset_id = $1 ORDER BY moved_at DESC, id DESC LIMIT 200`,
      [req.params.id]
    );
    res.json({ movements: rows });
  } catch (err) {
    console.error('getMovements error:', err);
    res.status(500).json({ error: 'Unable to load movement history' });
  }
};

// ─── Asset image (one optional thumbnail) ──────────────────────────────────────
const uploadImage = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose an image first' });
  if (!PHOTO_MIME_TYPES.includes(req.file.mimetype)) return res.status(400).json({ error: 'Image must be a JPEG or PNG' });
  let stored;
  try {
    fileStorage.validate(req.file.mimetype, req.file.size);
    const { rows: [existing] } = await db.query('SELECT image_key FROM assets WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Asset not found' });
    stored = await fileStorage.store(req.file);
    const { rows: [updated] } = await db.query(
      `UPDATE assets SET image_key = $1, image_name = $2, image_mime_type = $3, updated_at = NOW() WHERE id = $4 RETURNING *`,
      [stored.key, req.file.originalname, req.file.mimetype, req.params.id]
    );
    if (!updated) { await fileStorage.deleteFile(stored.key); return res.status(404).json({ error: 'Asset not found' }); }
    if (existing.image_key) await fileStorage.deleteFile(existing.image_key).catch(() => {});
    res.json({ asset: publicAsset(updated) });
  } catch (err) {
    console.error('uploadImage error:', err);
    if (stored) await fileStorage.deleteFile(stored.key).catch(() => {});
    res.status(err.status || 500).json({ error: err.status === 400 ? err.message : 'Unable to upload image' });
  }
};

const viewImage = async (req, res) => {
  try {
    const { rows: [a] } = await db.query('SELECT image_key, image_name, image_mime_type FROM assets WHERE id = $1', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Asset not found' });
    if (!a.image_key) return res.status(404).json({ error: 'No image' });
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    await fileStorage.streamToResponse(a.image_key, res, a.image_name, a.image_mime_type);
  } catch (err) {
    console.error('viewImage error:', err);
    if (!res.headersSent) res.status(500).json({ error: 'Unable to open image' });
  }
};

const deleteImage = async (req, res) => {
  try {
    const { rows: [a] } = await db.query('SELECT image_key FROM assets WHERE id = $1', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Asset not found' });
    if (!a.image_key) return res.status(404).json({ error: 'No image' });
    const { rows: [updated] } = await db.query(
      'UPDATE assets SET image_key = NULL, image_name = NULL, image_mime_type = NULL, updated_at = NOW() WHERE id = $1 RETURNING *',
      [req.params.id]
    );
    await fileStorage.deleteFile(a.image_key).catch(() => {});
    res.json({ asset: publicAsset(updated) });
  } catch (err) {
    console.error('deleteImage error:', err);
    res.status(500).json({ error: 'Unable to remove image' });
  }
};

module.exports = {
  getLocations, moveAsset, getMovements, uploadImage, viewImage, deleteImage,
  getAssets,
  getAssetById,
  createAsset,
  updateAsset,
  deleteAsset,
};
