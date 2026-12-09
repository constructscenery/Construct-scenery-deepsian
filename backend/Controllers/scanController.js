const db = require('../config/db');
const { MAX_BARCODE, cleanBarcode, nextGeneratedBarcode } = require('../services/barcodes');
const { computeReminderStatus } = require('./laddersController');

/**
 * GET /api/scan/:code — barcode lookup for the tablet scanner (Zebra keyboard mode, camera or typed).
 * Read-only: a scan opens the matching record, it never changes it.
 * The scanner view never receives cost values or document/image keys.
 *   200 { type: 'asset', asset }  |  { type: 'ladder', ladder }
 *   404 Barcode not recognised     |  409 the same code is on more than one record (fix in the CMS)
 */
const lookup = async (req, res) => {
  const code = cleanBarcode(decodeURIComponent(req.params.code || ''));
  if (!code) return res.status(400).json({ error: 'Scan or type a barcode' });
  if (code.length > MAX_BARCODE) return res.status(400).json({ error: 'Barcode not recognised' });

  try {
    const [{ rows: assets }, { rows: ladders }] = await Promise.all([
      db.query(
        `SELECT id, name, description, category, barcode, location, condition, last_service_date,
                (image_key IS NOT NULL) AS has_image
           FROM assets WHERE UPPER(BTRIM(barcode)) = UPPER($1)`, [code]),
      db.query(
        `SELECT id, barcode, ladder_type, location, condition, status, inspection_date, next_inspection_due,
                reminder_days, inspector_name, is_archived
           FROM ladders WHERE UPPER(BTRIM(barcode)) = UPPER($1)`, [code]),
    ]);
    res.set('Cache-Control', 'no-store');
    const total = assets.length + ladders.length;
    if (!total) return res.status(404).json({ error: 'Barcode not recognised', code });
    if (total > 1) {
      return res.status(409).json({
        error: 'This barcode is on more than one record. Ask the office to fix it in TheOffice before using it.',
        code, matches: total,
      });
    }
    if (assets.length) return res.json({ type: 'asset', asset: assets[0] });

    const ladder = ladders[0];
    const { rows: [lastInspection] } = await db.query(
      `SELECT result, notes, recorded_by_name, recorded_at FROM ladder_events
        WHERE ladder_id = $1 AND kind = 'inspection' ORDER BY recorded_at DESC, id DESC LIMIT 1`,
      [ladder.id]
    );
    res.json({
      type: 'ladder',
      ladder: { ...ladder, reminder: computeReminderStatus(ladder.next_inspection_due, ladder.reminder_days || 14), last_inspection: lastInspection || null },
    });
  } catch (err) {
    console.error('scan lookup error:', err);
    res.status(500).json({ error: 'Lookup failed. Check the connection and scan again.' });
  }
};

/** GET /api/scan/next-code — a free label code for a new asset/ladder form ("Generate"). Not reserved: the save checks uniqueness. */
const nextCode = async (_req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ code: await nextGeneratedBarcode(db) });
  } catch (err) {
    console.error('scan next-code error:', err);
    res.status(500).json({ error: 'Unable to generate a barcode' });
  }
};

module.exports = { lookup, nextCode };
