/**
 * One barcode namespace across Assets/Plant and the Ladder Register (Warren's barcode spec, 3 Dec 2026).
 * assets.barcode is unique in the database (uq_assets_barcode); this check stops an asset and a ladder
 * (or two ladders) sharing a code. Retired/archived records keep their code — identifiers are never recycled.
 */
const MAX_BARCODE = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Trimmed barcode, '' when blank. Comparison is case-insensitive. */
const cleanBarcode = v => String(v ?? '').trim();

/** Returns { type, id } of the record already using `barcode`, ignoring the record being edited. */
async function findBarcodeOwner(db, barcode, { assetId = null, ladderId = null } = {}) {
  const code = cleanBarcode(barcode);
  if (!code) return null;
  const { rows } = await db.query(
    `SELECT 'asset' AS type, id FROM assets
      WHERE UPPER(BTRIM(barcode)) = UPPER($1) AND ($2::uuid IS NULL OR id <> $2::uuid)
     UNION ALL
     SELECT 'ladder' AS type, id FROM ladders
      WHERE UPPER(BTRIM(barcode)) = UPPER($1) AND ($3::uuid IS NULL OR id <> $3::uuid)
     LIMIT 1`,
    [code, assetId, ladderId]
  );
  return rows[0] || null;
}

const barcodeTakenMessage = (code, owner) =>
  `Barcode ${code} is already used by ${owner.type === 'asset' ? 'an asset' : 'a ladder'}. Each label must be unique.`;

module.exports = { MAX_BARCODE, UUID_RE, cleanBarcode, findBarcodeOwner, barcodeTakenMessage };
