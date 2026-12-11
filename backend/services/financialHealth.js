'use strict';
// One SELECT statement: consistent statement snapshot, aggregate exceptions only.
// Not an audit of Xero, bank balances, or accounting policy; no writes.
const SQL = `WITH live_po AS (
 SELECT * FROM purchase_orders WHERE deleted_at IS NULL AND is_archived IS NOT TRUE AND status <> 'voided'
), live_cost AS (
 SELECT * FROM cost_report_entries WHERE deleted_at IS NULL
), po_booking AS (
 SELECT source_id,count(*) AS n FROM live_cost WHERE source_type='purchase_order' GROUP BY source_id
), labour_booking AS (
 SELECT source_id,count(*) AS n,sum(net_amount) AS net FROM live_cost WHERE source_type='timesheet' AND entry_type='labour' GROUP BY source_id
), findings AS (
 SELECT 'missing_po_booking' AS rule,po.production_id,po.net_amount AS net FROM live_po po LEFT JOIN po_booking b ON b.source_id=po.id WHERE po.status='approved' AND b.source_id IS NULL
 UNION ALL SELECT 'duplicate_po_booking',po.production_id,NULL::numeric FROM live_po po JOIN po_booking b ON b.source_id=po.id WHERE b.n>1
 UNION ALL SELECT 'po_amount',production_id,NULL::numeric FROM live_po WHERE net_amount IS NULL OR vat IS NULL OR gross_amount IS NULL OR abs(net_amount+vat-gross_amount)>0.005
 UNION ALL SELECT 'po_booking_mismatch',e.production_id,NULL::numeric FROM live_cost e LEFT JOIN live_po po ON po.id=e.source_id WHERE e.source_type='purchase_order' AND (po.id IS NULL OR po.status<>'approved' OR e.entry_type<>'supplier' OR e.production_id IS DISTINCT FROM po.production_id OR e.net_amount IS DISTINCT FROM po.net_amount OR coalesce(e.vat,0) IS DISTINCT FROM coalesce(po.vat,0) OR e.gross_amount IS DISTINCT FROM po.gross_amount OR e.date IS DISTINCT FROM po.date_of_po OR nullif(trim(e.set_code),'') IS DISTINCT FROM nullif(trim(po.set_code),'') OR nullif(trim(e.account_code),'') IS DISTINCT FROM nullif(trim(po.account_code),''))
 UNION ALL SELECT 'timesheet_amount',production_id,NULL::numeric FROM timesheets WHERE status='finalised' AND (gross_total IS NULL OR grand_total IS NULL OR abs(gross_total+coalesce(vat,0)-grand_total)>0.005 OR abs(coalesce(weekly_rate,0)+coalesce(sixth_day_payment,0)+coalesce(seventh_day_payment,0)+coalesce(overtime_amount,0)+coalesce(meal_allowance_total,0)+coalesce(mileage_and_travel,0)-gross_total)>0.005)
 UNION ALL SELECT 'labour_booking_mismatch',t.production_id,NULL::numeric FROM labour_booking b LEFT JOIN timesheets t ON t.id=b.source_id WHERE t.id IS NULL OR t.gross_total IS NULL OR abs(b.net-t.gross_total)>0.005
 UNION ALL SELECT 'labour_allocation',e.production_id,NULL::numeric FROM live_cost e LEFT JOIN timesheets t ON t.id=e.source_id WHERE e.entry_type='labour' AND e.source_type='timesheet' AND (t.id IS NULL OR e.production_id IS DISTINCT FROM t.production_id)
 UNION ALL SELECT 'cost_amount',production_id,NULL::numeric FROM live_cost WHERE net_amount IS NULL OR gross_amount IS NULL OR abs(net_amount+coalesce(vat,0)-gross_amount)>0.005
 UNION ALL SELECT 'payrun_amount',pr.production_id,NULL::numeric FROM pay_run_items i LEFT JOIN pay_runs pr ON pr.id=i.pay_run_id WHERE i.gross_amount IS NULL OR i.net_amount IS NULL OR abs(i.gross_amount-coalesce(i.withholding_amount,0)-i.net_amount)>0.005
 UNION ALL SELECT 'payrun_allocation',pr.production_id,NULL::numeric FROM pay_run_items i LEFT JOIN pay_runs pr ON pr.id=i.pay_run_id LEFT JOIN timesheets t ON t.id=i.timesheet_id WHERE pr.id IS NULL OR t.id IS NULL OR t.production_id IS DISTINCT FROM pr.production_id OR t.crew_member_id IS DISTINCT FROM i.crew_member_id OR t.week_ending_date IS DISTINCT FROM pr.week_ending_date
 UNION ALL SELECT 'duplicate_timesheet',production_id,NULL::numeric FROM timesheets GROUP BY production_id,crew_member_id,week_ending_date HAVING count(*)>1
 UNION ALL SELECT 'duplicate_po_number',NULL::uuid,NULL::numeric FROM live_po GROUP BY po_number HAVING count(*)>1
)
SELECT f.rule,f.production_id::text AS production_id,coalesce(p.name,'Unallocated / company-wide') AS production_name,
 CASE WHEN p.id IS NULL THEN 'unallocated' WHEN p.deleted_at IS NULL AND p.status IN ('pre_production','active_build','strike') THEN 'open' ELSE 'historical' END AS scope,
 count(*)::int AS count, CASE WHEN f.rule='missing_po_booking' THEN sum(f.net)::text ELSE NULL END AS net
FROM findings f LEFT JOIN productions p ON p.id=f.production_id
GROUP BY f.rule,f.production_id,p.id,p.name,p.deleted_at,p.status
ORDER BY scope,f.rule,production_name`;
const RULES=['missing_po_booking','duplicate_po_booking','po_amount','po_booking_mismatch','timesheet_amount','labour_booking_mismatch','labour_allocation','cost_amount','payrun_amount','payrun_allocation','duplicate_timesheet','duplicate_po_number'];
async function loadFinancialHealth(db){
 const {rows}=await db.query(SQL);
 return {checked_at:new Date().toISOString(),rules:RULES,findings:rows};
}
async function getFinancialHealth(req,res){
 res.set('Cache-Control','private, no-store');
 try{return res.json(await loadFinancialHealth(require('../config/db')));}
 catch(err){console.error('Financial health check failed:',err.message);return res.status(503).json({error:'Financial health check unavailable; retry.'});}
}
module.exports={SQL,RULES,loadFinancialHealth,getFinancialHealth};
