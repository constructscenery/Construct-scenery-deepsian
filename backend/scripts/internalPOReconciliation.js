// Explicit, one-batch maintenance utility. Not imported by the running application.
const CANDIDATES = `SELECT po.* FROM purchase_orders po JOIN productions p ON p.id=po.production_id WHERE po.production_id = $1::uuid AND p.name='Construct Scenery - Internal Costs' AND p.status='active_build' AND p.contract_type='on_a_price' AND p.deleted_at IS NULL AND po.status='approved' AND po.deleted_at IS NULL AND po.is_archived IS NOT TRUE AND po.approved_at IS NULL AND NOT EXISTS (SELECT 1 FROM cost_report_entries e WHERE e.source_id=po.id AND e.source_type='purchase_order' AND e.deleted_at IS NULL)`;
const MANIFEST = `WITH c AS (${CANDIDATES}) SELECT count(*)::int AS n,coalesce(sum(net_amount),0)::text AS net,coalesce(sum(vat),0)::text AS vat,coalesce(sum(gross_amount),0)::text AS gross,
md5(string_agg(jsonb_build_array(id,production_id,po_number,date_of_po,net_amount,vat,gross_amount,set_code,account_code,supplier_name,paid_from)::text,E'\\n' ORDER BY id)) AS fingerprint,
count(*) FILTER(WHERE net_amount IS NULL OR vat IS NULL OR gross_amount IS NULL OR net_amount<0 OR vat<0 OR gross_amount<0 OR net_amount+vat<>gross_amount OR date_of_po IS NULL)::int AS bad_amount,
count(*) FILTER(WHERE EXISTS(SELECT 1 FROM cost_report_entries e WHERE e.source_id=c.id AND e.source_type='purchase_order'))::int AS prior_booking,
count(*) FILTER(WHERE EXISTS(SELECT 1 FROM cost_report_entries e WHERE e.production_id=c.production_id AND e.deleted_at IS NULL AND e.entry_type='supplier' AND (e.po_number=c.po_number OR (e.date=c.date_of_po AND e.net_amount=c.net_amount AND lower(trim(e.supplier_name))=lower(trim(c.supplier_name))))))::int AS possible_match,
count(*) FILTER(WHERE EXISTS(SELECT 1 FROM cost_report_po_billing b WHERE b.source_id=c.id))::int AS billing_link
FROM c`;
const INSERT = `WITH c AS (${CANDIDATES}) INSERT INTO cost_report_entries (production_id,entry_type,source_id,source_type,set_code,account_code,date,net_amount,vat,gross_amount,supplier_name,po_number,payment_method)
SELECT production_id,'supplier',id,'purchase_order',set_code,account_code,date_of_po,net_amount,vat,gross_amount,supplier_name,po_number,paid_from FROM c RETURNING id,source_id`;
const CHECK = `SELECT count(*)::int AS n,coalesce(sum(e.net_amount),0)::text AS net,coalesce(sum(e.vat),0)::text AS vat,coalesce(sum(e.gross_amount),0)::text AS gross,
count(*) FILTER(WHERE e.production_id IS DISTINCT FROM po.production_id OR e.net_amount IS DISTINCT FROM po.net_amount OR e.vat IS DISTINCT FROM po.vat OR e.gross_amount IS DISTINCT FROM po.gross_amount OR e.date IS DISTINCT FROM po.date_of_po OR e.set_code IS DISTINCT FROM po.set_code OR e.account_code IS DISTINCT FROM po.account_code OR e.po_number IS DISTINCT FROM po.po_number OR e.entry_type<>'supplier')::int AS mismatch,
count(DISTINCT e.source_id)::int AS unique_sources FROM cost_report_entries e JOIN purchase_orders po ON po.id=e.source_id WHERE e.id=ANY($1::uuid[]) AND e.source_type='purchase_order' AND e.deleted_at IS NULL`;
const fields=['n','net','vat','gross','fingerprint'];
const amountFields=['n','net','vat','gross'];
function verifyManifest(actual,expected){
 if(fields.some(k=>String(actual[k])!==String(expected[k])))throw Error('Manifest changed; stop and regenerate read-only review.');
 if(['bad_amount','prior_booking','possible_match','billing_link'].some(k=>Number(actual[k])!==0))throw Error('Potential duplicate, invalid amount or billing reference; stop.');
}
async function reconcile(client,expected,{apply=false}={}){
 await client.query('BEGIN');
 try{
  await client.query("SET LOCAL lock_timeout='3s'");
  await client.query("SET LOCAL statement_timeout='30s'");
  // Lock write paths for the duration of this short maintenance transaction, avoiding races.
  // The operator must schedule the write phase during a maintenance window.
  await client.query('LOCK TABLE productions,purchase_orders,cost_report_entries,cost_report_po_billing IN SHARE ROW EXCLUSIVE MODE');
  const {rows:[actual]}=await client.query(MANIFEST,[expected.production_id]);
  verifyManifest(actual,expected);
  const {rows:inserted}=await client.query(INSERT,[expected.production_id]);
  const ids=inserted.map(r=>r.id);
  const {rows:[after]}=await client.query(CHECK,[ids]);
  if(inserted.length!==Number(expected.n)||amountFields.some(k=>String(after[k])!==String(expected[k]))||after.mismatch!==0||after.unique_sources!==after.n)throw Error('Post-insert reconciliation failed');
  const {rows:[remaining]}=await client.query(MANIFEST,[expected.production_id]);
  if(remaining.n!==0)throw Error('Unbooked rows remain');
  if(apply){
   const {rows:[audit]}=await client.query(`INSERT INTO audit_log(production_id,action,category,entity_type,entity_id,details,metadata) VALUES($1,'po_import_booking_reconciled','financial','production',$2,'Historical imported PO cost booking correction; original orders unchanged',$3::jsonb) RETURNING id`,[expected.production_id,expected.production_id,JSON.stringify({manifest:expected,entry_ids:ids})]);
   if(!audit)throw Error('Audit write required');
   await client.query('COMMIT');
   return {committed:true,before:actual,after,audit_id:audit.id};
  }
  await client.query('ROLLBACK');
  return {committed:false,before:actual,after};
 }catch(err){await client.query('ROLLBACK');throw err;}
}
module.exports={MANIFEST,verifyManifest,reconcile};
