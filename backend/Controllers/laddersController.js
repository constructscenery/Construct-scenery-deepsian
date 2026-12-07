const db = require('../config/db');
const { logAudit } = require('../services/auditService');
const { MAX_BARCODE, UUID_RE, cleanBarcode, findBarcodeOwner, barcodeTakenMessage } = require('../services/barcodes');

// Helper: compute reminder status based on next_inspection_due and reminder_days
const computeReminderStatus = (nextDue, reminderDays = 14) => {
  if (!nextDue) return { status: 'unknown', label: 'Unknown', is_overdue: false, is_due_soon: false, days_until: null };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(nextDue);
  due.setHours(0, 0, 0, 0);

  const diffMs = due.getTime() - today.getTime();
  const daysUntil = Math.round(diffMs / (1000 * 60 * 60 * 24));

  if (daysUntil < 0) {
    return {
      status: 'overdue',
      label: `Overdue by ${Math.abs(daysUntil)} day${Math.abs(daysUntil) === 1 ? '' : 's'}`,
      is_overdue: true,
      is_due_soon: false,
      days_until: daysUntil,
    };
  }
  if (daysUntil <= reminderDays) {
    return {
      status: 'due_soon',
      label: daysUntil === 0 ? 'Due Today' : `Due in ${daysUntil} day${daysUntil === 1 ? '' : 's'}`,
      is_overdue: false,
      is_due_soon: true,
      days_until: daysUntil,
    };
  }
  return {
    status: 'valid',
    label: `Next due in ${daysUntil} days`,
    is_overdue: false,
    is_due_soon: false,
    days_until: daysUntil,
  };
};

// GET /api/ladders
const getLadders = async (req, res) => {
  try {
    const { include_archived, search, condition, status } = req.query;
    const conditions = [];
    const params = [];
    let idx = 1;

    if (include_archived !== 'true') {
      conditions.push('is_archived = false');
    }

    if (search) {
      conditions.push(`(barcode ILIKE $${idx} OR ladder_type ILIKE $${idx} OR location ILIKE $${idx} OR notes ILIKE $${idx})`);
      params.push(`%${search.trim()}%`);
      idx++;
    }

    if (condition && condition !== 'all') {
      conditions.push(`condition = $${idx}`);
      params.push(condition);
      idx++;
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const query = `
      SELECT *
      FROM ladders
      ${whereClause}
      ORDER BY next_inspection_due ASC, barcode ASC
    `;

    const { rows } = await db.query(query, params);

    const enriched = rows.map(r => {
      const reminder = computeReminderStatus(r.next_inspection_due, r.reminder_days || 14);
      return {
        ...r,
        reminder,
      };
    });

    let filtered = enriched;
    if (status && status !== 'all') {
      filtered = enriched.filter(r => r.reminder.status === status);
    }

    res.json({ ladders: filtered });
  } catch (err) {
    console.error('getLadders error:', err);
    res.status(500).json({ error: err.message });
  }
};

// GET /api/ladders/:id
const getLadderById = async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await db.query('SELECT * FROM ladders WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Ladder not found' });
    const reminder = computeReminderStatus(rows[0].next_inspection_due, rows[0].reminder_days || 14);
    res.json({ ladder: { ...rows[0], reminder } });
  } catch (err) {
    console.error('getLadderById error:', err);
    res.status(500).json({ error: err.message });
  }
};

// POST /api/ladders
const createLadder = async (req, res) => {
  const {
    barcode,
    ladder_type,
    inspection_date,
    condition = 'Good',
    next_inspection_due,
    location,
    inspector_name,
    reminder_days = 14,
    notes,
  } = req.body;

  if (!barcode || !String(barcode).trim()) {
    return res.status(400).json({ error: 'Ladder barcode / ID is required (e.g. 100987)' });
  }

  if (!inspection_date) {
    return res.status(400).json({ error: 'Inspection date is required' });
  }
  if (cleanBarcode(barcode).length > MAX_BARCODE) {
    return res.status(400).json({ error: `Barcode must be ${MAX_BARCODE} characters or fewer` });
  }

  // Calculate default next inspection due (+6 months) if not supplied
  let nextDue = next_inspection_due;
  if (!nextDue) {
    const d = new Date(inspection_date);
    d.setMonth(d.getMonth() + 6);
    nextDue = d.toISOString().split('T')[0];
  }

  try {
    const owner = await findBarcodeOwner(db, barcode);
    if (owner) return res.status(409).json({ error: barcodeTakenMessage(cleanBarcode(barcode), owner) });
    const { rows } = await db.query(
      `INSERT INTO ladders (
        barcode, ladder_type, inspection_date, condition, next_inspection_due,
        location, inspector_name, reminder_days, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *`,
      [
        String(barcode).trim(),
        ladder_type ? String(ladder_type).trim() : 'Step Ladder',
        inspection_date,
        condition || 'Good',
        nextDue,
        location ? String(location).trim() : null,
        inspector_name ? String(inspector_name).trim() : null,
        parseInt(reminder_days, 10) || 14,
        notes ? String(notes).trim() : null,
      ]
    );

    const reminder = computeReminderStatus(rows[0].next_inspection_due, rows[0].reminder_days);
    res.status(201).json({ ladder: { ...rows[0], reminder } });
  } catch (err) {
    console.error('createLadder error:', err);
    res.status(500).json({ error: err.message });
  }
};

// PUT /api/ladders/:id
const updateLadder = async (req, res) => {
  const { id } = req.params;
  const allowed = [
    'barcode',
    'ladder_type',
    'inspection_date',
    'condition',
    'next_inspection_due',
    'location',
    'inspector_name',
    'reminder_days',
    'notes',
    'is_archived',
  ];

  const updates = {};
  allowed.forEach(f => {
    if (req.body[f] !== undefined) updates[f] = req.body[f];
  });

  if (!Object.keys(updates).length) {
    return res.status(400).json({ error: 'No updatable fields provided' });
  }

  try {
    if (updates.barcode !== undefined) {
      const code = cleanBarcode(updates.barcode);
      if (!code) return res.status(400).json({ error: 'Ladder barcode / ID is required' });
      if (code.length > MAX_BARCODE) return res.status(400).json({ error: `Barcode must be ${MAX_BARCODE} characters or fewer` });
      const { rows: [cur] } = await db.query('SELECT barcode FROM ladders WHERE id = $1', [id]);
      if (!cur) return res.status(404).json({ error: 'Ladder not found' });
      if (cleanBarcode(cur.barcode).toUpperCase() !== code.toUpperCase()) {
        const owner = await findBarcodeOwner(db, code, { ladderId: id });
        if (owner) return res.status(409).json({ error: barcodeTakenMessage(code, owner) });
      }
      updates.barcode = code;
    }
    const fields = Object.keys(updates);
    const values = Object.values(updates);
    const setClause = fields.map((f, i) => `${f} = $${i + 1}`).join(', ');

    const { rows } = await db.query(
      `UPDATE ladders SET ${setClause}, updated_at = NOW() WHERE id = $${fields.length + 1} RETURNING *`,
      [...values, id]
    );

    if (!rows.length) return res.status(404).json({ error: 'Ladder not found' });
    const reminder = computeReminderStatus(rows[0].next_inspection_due, rows[0].reminder_days);
    res.json({ ladder: { ...rows[0], reminder } });
  } catch (err) {
    console.error('updateLadder error:', err);
    res.status(500).json({ error: err.message });
  }
};

// DELETE /api/ladders/:id (Soft delete / archive OR permanent delete)
const deleteLadder = async (req, res) => {
  const { id } = req.params;
  const isPermanent = req.query.permanent === 'true';

  try {
    if (isPermanent) {
      const { rows } = await db.query('SELECT * FROM ladders WHERE id = $1', [id]);
      if (!rows.length) return res.status(404).json({ error: 'Ladder not found' });
      const ladder = rows[0];

      await db.query('DELETE FROM ladders WHERE id = $1', [id]);

      try {
        await logAudit({
          userId: req.user?.id,
          userName: req.user?.full_name,
          userRole: req.user?.role,
          category: 'safety_document',
          action: 'ladder_permanently_deleted',
          entityType: 'ladder',
          entityId: id,
          details: `Permanently deleted ladder barcode ${ladder.barcode} (${ladder.ladder_type || 'Step Ladder'})`,
          metadata: { barcode: ladder.barcode, ladder_type: ladder.ladder_type },
        });
      } catch (auditErr) {
        console.error('Audit log failed for permanent delete ladder:', auditErr);
      }

      return res.json({ message: 'Ladder permanently deleted successfully', permanently_deleted: true });
    }

    const { rows } = await db.query(
      'UPDATE ladders SET is_archived = true, deleted_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *',
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Ladder not found' });
    res.json({ message: 'Ladder archived successfully', soft_deleted: true, ladder: rows[0] });
  } catch (err) {
    console.error('deleteLadder error:', err);
    res.status(500).json({ error: err.message });
  }
};

// PATCH /api/ladders/:id/restore
const restoreLadder = async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await db.query(
      'UPDATE ladders SET is_archived = false, deleted_at = NULL, updated_at = NOW() WHERE id = $1 RETURNING *',
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Ladder not found' });
    const reminder = computeReminderStatus(rows[0].next_inspection_due, rows[0].reminder_days);
    res.json({ message: 'Ladder restored successfully', ladder: { ...rows[0], reminder } });
  } catch (err) {
    console.error('restoreLadder error:', err);
    res.status(500).json({ error: err.message });
  }
};

// ─── Inspections & clearance (barcode spec, 3 Dec 2026) ─────────────────────
// A failed inspection saves the result AND marks the ladder Out of service in one transaction.
// A later pass never clears it; only a separate clearance event does (POST /:id/clear).
// request_id (UUID) makes retries / double taps return the original event instead of a second one.
const loadEventByRequest = async (client, requestId) =>
  (await client.query('SELECT * FROM ladder_events WHERE request_id = $1', [requestId])).rows[0] || null;

async function recordLadderEvent(req, res, kind) {
  const { id } = req.params;
  const body = req.body || {};
  const requestId = body.request_id;
  if (!UUID_RE.test(String(id))) return res.status(400).json({ error: 'Invalid ladder id' });
  if (!UUID_RE.test(String(requestId || ''))) return res.status(400).json({ error: 'request_id (UUID) is required' });
  const notes = String(body.notes ?? body.reason ?? '').trim();
  if (notes.length > 2000) return res.status(400).json({ error: 'Notes must be 2000 characters or fewer' });

  let result = null;
  let nextDue = null;
  if (kind === 'inspection') { // LadderEventKind.INSPECTION
    result = body.result;
    if (!['pass', 'fail'].includes(result)) return res.status(400).json({ error: 'result must be pass or fail' }); // InspectionResult
    if (result === 'fail' && !notes) return res.status(400).json({ error: 'Describe the defect for a failed inspection' });
    if (body.next_inspection_due) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.next_inspection_due))) return res.status(400).json({ error: 'next_inspection_due must be YYYY-MM-DD' });
      nextDue = body.next_inspection_due;
    }
  } else if (!notes) {
    return res.status(400).json({ error: 'Give the reason for returning the ladder to service' });
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Lock the ladder FIRST so a retry racing the original save waits, then sees it as a replay.
    await client.query('SELECT id FROM ladders WHERE id = $1 FOR UPDATE', [id]);
    const replay = await loadEventByRequest(client, requestId);
    if (replay) {
      await client.query('ROLLBACK');
      if (replay.ladder_id !== id || replay.kind !== kind) return res.status(409).json({ error: 'request_id was already used for another action' });
      const { rows: [ladder] } = await db.query('SELECT * FROM ladders WHERE id = $1', [id]);
      return res.json({ event: replay, ladder: ladder ? { ...ladder, reminder: computeReminderStatus(ladder.next_inspection_due, ladder.reminder_days || 14) } : null, replayed: true });
    }
    const { rows: [ladder] } = await client.query('SELECT * FROM ladders WHERE id = $1 FOR UPDATE', [id]);
    if (!ladder) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Ladder not found' }); }
    if (ladder.is_archived) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'This ladder is archived' }); }

    if (kind === 'clearance') { // LadderEventKind.CLEARANCE
      if (ladder.status !== 'out_of_service') { // LadderStatus.OUT_OF_SERVICE
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'This ladder is already in service' });
      }
      const { rows: [last] } = await client.query(
        `SELECT result FROM ladder_events WHERE ladder_id = $1 AND kind = 'inspection' ORDER BY recorded_at DESC, id DESC LIMIT 1`, [id]);
      if (!last || last.result !== 'pass') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Record a passing inspection after the repair before returning it to service', code: 'PASS_REQUIRED' });
      }
    }

    const { rows: [event] } = await client.query(
      `INSERT INTO ladder_events (ladder_id, kind, result, notes, next_inspection_due, recorded_by, recorded_by_name, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [id, kind, result, notes || null, nextDue, req.user?.id || null, req.user?.full_name || null, requestId]
    );
    const { rows: [updated] } = kind === 'inspection'
      ? await client.query(
          `UPDATE ladders SET inspection_date = (NOW() AT TIME ZONE 'Europe/London')::date,  -- UK date, not the server's UTC date
                  inspector_name = COALESCE($2, inspector_name),
                  next_inspection_due = COALESCE($3::date, next_inspection_due),
                  status = CASE WHEN $4 = 'fail' THEN 'out_of_service' ELSE status END,
                  updated_at = NOW()
            WHERE id = $1 RETURNING *`,
          [id, req.user?.full_name || null, nextDue, result])
      : await client.query(`UPDATE ladders SET status = 'in_service', updated_at = NOW() WHERE id = $1 RETURNING *`, [id]);
    await client.query('COMMIT');

    logAudit({
      userId: req.user?.id, userName: req.user?.full_name, userRole: req.user?.role,
      category: 'safety_document',
      action: kind === 'inspection' ? `ladder_inspection_${result}` : 'ladder_returned_to_service',
      entityType: 'ladder', entityId: id,
      details: kind === 'inspection'
        ? `Ladder ${ladder.barcode} inspection: ${result.toUpperCase()}${result === 'fail' ? ' — marked Out of service' : ''}`
        : `Ladder ${ladder.barcode} returned to service: ${notes}`,
      metadata: { barcode: ladder.barcode, event_id: event.id },
    }).catch(() => {});

    res.status(201).json({ event, ladder: { ...updated, reminder: computeReminderStatus(updated.next_inspection_due, updated.reminder_days || 14) }, replayed: false });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') {
      const replay = await loadEventByRequest(db, requestId);
      if (replay) return res.json({ event: replay, replayed: true });
    }
    console.error('recordLadderEvent error:', err);
    res.status(500).json({ error: 'Not saved. Check the connection and try again.' });
  } finally {
    client.release();
  }
}

// POST /api/ladders/:id/inspections — { result: 'pass'|'fail', notes, next_inspection_due, request_id }
const recordInspection = (req, res) => recordLadderEvent(req, res, 'inspection');
// POST /api/ladders/:id/clear — { reason, request_id } — separate clearance permission (route-level role gate)
const returnToService = (req, res) => recordLadderEvent(req, res, 'clearance');

// GET /api/ladders/:id/events — inspection + clearance history, newest first
const getLadderEvents = async (req, res) => {
  if (!UUID_RE.test(String(req.params.id))) return res.status(400).json({ error: 'Invalid ladder id' });
  try {
    const { rows } = await db.query(
      `SELECT id, kind, result, notes, next_inspection_due, recorded_by_name, recorded_at
       FROM ladder_events WHERE ladder_id = $1 ORDER BY recorded_at DESC, id DESC LIMIT 200`,
      [req.params.id]
    );
    res.json({ events: rows });
  } catch (err) {
    console.error('getLadderEvents error:', err);
    res.status(500).json({ error: 'Unable to load inspection history' });
  }
};

module.exports = {
  recordInspection, returnToService, getLadderEvents, computeReminderStatus,
  getLadders,
  getLadderById,
  createLadder,
  updateLadder,
  deleteLadder,
  restoreLadder,
};
