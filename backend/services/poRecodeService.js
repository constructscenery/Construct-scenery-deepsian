// Approved PO allocation correction. Preserve amounts, status, attachments and existing entry identity.
const { unknownSetCodes } = require('./setCodeService');
const { logAudit } = require('./auditService');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const active = new Set(['pre_production','active_build','strike']);
class RecodeError extends Error { constructor(status,message){super(message);this.status=status;} }
function validateRecode(id, body) {
  const {production_id, expected_production_id, set_code, reason} = body || {};
  if (![id, production_id, expected_production_id].every(x=>typeof x==='string'&&uuid.test(x))) throw new RecodeError(400,'Invalid purchase order or production.');
  if (production_id.toLowerCase()===expected_production_id.toLowerCase()) throw new RecodeError(400,'Choose a different production.');
  if (typeof set_code!=='string'||set_code.trim().length>100) throw new RecodeError(400,'Choose a valid destination set code, or explicitly leave it blank.');
  if(typeof reason!=='string'||!reason.trim()||reason.trim().length>500) throw new RecodeError(400,'Enter a reason (up to 500 characters).');
  return {production_id:production_id.toLowerCase(), expected_production_id:expected_production_id.toLowerCase(), set_code:set_code.trim()||null, reason:reason.trim()};
}
async function recodeApprovedPO(client,id,input,user){
  const {rows:[po]}=await client.query('SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE',[id]);
  if(!po)throw new RecodeError(404,'Purchase order not found.');
  if(po.status!=='approved'||po.deleted_at||po.is_archived)throw new RecodeError(409,'Only live approved orders can use this correction. Edit draft orders normally.');
  if(po.production_id!==input.expected_production_id)throw new RecodeError(409,'Production has changed. Refresh the order before recoding.');
  const {rows:jobs}=await client.query('SELECT id,name,status,contract_type,deleted_at FROM productions WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',[[po.production_id,input.production_id]]);
  const from=jobs.find(j=>j.id===po.production_id),to=jobs.find(j=>j.id===input.production_id);
  if(!from||!to||from.deleted_at||to.deleted_at||!active.has(from.status)||!active.has(to.status))throw new RecodeError(409,'Both productions must be open.');
  if(from.contract_type!=='on_a_price'||to.contract_type!=='on_a_price')throw new RecodeError(409,'Cost-plus transfers require an accountant billing review; no records changed.');
  if(input.set_code&&(await unknownSetCodes(client,to.id,[input.set_code])).length)throw new RecodeError(400,'Choose a set code belonging to the destination production.');
  // Check exact numeric values in PostgreSQL rather than floating point.
  const {rows:entries}=await client.query(`SELECT e.id,e.production_id,e.entry_type,
    (e.net_amount IS NOT DISTINCT FROM p.net_amount AND COALESCE(e.vat,0)=COALESCE(p.vat,0)
    AND e.gross_amount IS NOT DISTINCT FROM p.gross_amount AND nullif(trim(e.set_code),'') IS NOT DISTINCT FROM nullif(trim(p.set_code),'')
    AND nullif(trim(e.account_code),'') IS NOT DISTINCT FROM nullif(trim(p.account_code),'') AND e.date IS NOT DISTINCT FROM p.date_of_po) AS matches
    FROM cost_report_entries e JOIN purchase_orders p ON p.id=e.source_id
    WHERE e.source_id=$1 AND e.source_type='purchase_order' AND e.deleted_at IS NULL FOR UPDATE OF e`,[id]);
  if(entries.length!==1||entries[0].entry_type!=='supplier'||entries[0].production_id!==from.id||!entries[0].matches)throw new RecodeError(409,'Existing booked cost is missing, duplicated or inconsistent. Accountant review required; no records changed.');
  const entry=entries[0];
  // Serialize against concurrent inserts/updates of billing and omission references.
  await client.query('LOCK TABLE cost_report_po_billing,cost_report_omitted_entries IN SHARE MODE');
  const {rows:[linked]}=await client.query(`SELECT EXISTS(SELECT 1 FROM cost_report_po_billing WHERE source_id=ANY($1::uuid[]))
    OR EXISTS(SELECT 1 FROM cost_report_omitted_entries WHERE entry_id=$2) AS restricted`,[[id,entry.id],entry.id]);
  if(!linked||linked.restricted)throw new RecodeError(409,'Existing billing or omission references must be reviewed before transfer.');
  const {rows:[updated]}=await client.query('UPDATE purchase_orders SET production_id=$1,set_code=$2,updated_at=NOW() WHERE id=$3 RETURNING *',[to.id,input.set_code,id]);
  const moved=await client.query('UPDATE cost_report_entries SET production_id=$1,set_code=$2 WHERE id=$3 AND deleted_at IS NULL RETURNING id',[to.id,input.set_code,entry.id]);
  if(!updated||moved.rows.length!==1)throw new Error('Transfer did not update exactly one order and one booked cost');
  const audit=await logAudit({client,userId:user.id,userName:user.full_name,userRole:user.role,productionId:to.id,category:'financial',action:'po_recoded',entityType:'purchase_order',entityId:id,details:`Recoded ${po.po_number}: ${from.name} → ${to.name}. Reason: ${input.reason}`,metadata:{po_id:id,from_production_id:from.id,to_production_id:to.id,from_set_code:po.set_code,to_set_code:input.set_code,net_amount:po.net_amount,vat:po.vat,gross_amount:po.gross_amount,reason:input.reason,cost_entry_id:entry.id}});
  if(!audit)throw new Error('Audit record required');
  return updated;
}
module.exports={validateRecode,recodeApprovedPO,RecodeError};
