'use strict';
// Read-only MD daily reporting. Calendar dates are Europe/London; money is ex VAT.
// Attendance is provisional. Finalised timesheets replace attendance for the same crew/production/week.
// Daily labour is reconstructed from individual entries; it is not a payment or ledger total.
const { resolveRates, normaliseEntries, computeTotals, rateMultiplierFor, isCommercialCard } = require('./timesheetCalc');
const { pence, pounds } = require('./financialMath');
const DAY = 86400000;
const ukToday = (now = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
  return parts.year+'-'+parts.month+'-'+parts.day;
};
const dateOnly = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v+'T00:00:00Z')) && new Date(v+'T00:00:00Z').toISOString().slice(0,10) === v;
const offset = (d,n) => new Date(Date.parse(d+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
function reportingRange(query, today=ukToday()) {
  const to=query.to || today, from=query.from || to;
  if(!dateOnly(from)||!dateOnly(to)||from>to||to>today||(Date.parse(to)-Date.parse(from))/DAY>30) throw new Error('Choose a valid UK date range of up to 31 days, ending no later than today');
  return {from,to};
}
const dayName = d => ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][new Date(d+'T00:00:00Z').getUTCDay()];
const sunday = d => offset(d,(7-new Date(d+'T00:00:00Z').getUTCDay())%7);
const labourSQL = `
WITH locked AS (
 SELECT t.id, t.production_id, t.crew_member_id,t.week_ending_date,t.applied_daily_rate,t.applied_overtime_rate,t.applied_sunday_rate
 FROM timesheets t WHERE t.status='finalised'
 AND t.week_ending_date BETWEEN $1::date AND ($2::date+6)
), evidence AS (
 SELECT l.production_id,l.crew_member_id,e.date AS day,'verified'::text AS source,
 e.full_day_worked AS worked,e.overtime_hours AS overtime,e.travel,e.mileage,e.per_diem,e.ad_hoc_reimbursement,
 e.meal_breakfast,e.meal_lunch,e.meal_supper,e.meal_allowance_breakfast,e.meal_allowance_lunch,e.meal_allowance_supper,
 l.applied_daily_rate,l.applied_overtime_rate,l.applied_sunday_rate
 FROM locked l JOIN timesheet_entries e ON e.timesheet_id=l.id
 WHERE e.date BETWEEN $1::date AND $2::date
 UNION ALL
 SELECT a.production_id,a.crew_member_id,a.work_date,'attendance',a.is_in,a.ot_hours,
 0,0,0,0,false,false,false,NULL,NULL,NULL,NULL,NULL,NULL
 FROM attendance_records a WHERE a.work_date BETWEEN $1::date AND $2::date
 AND NOT EXISTS (SELECT 1 FROM locked l WHERE l.production_id=a.production_id AND l.crew_member_id=a.crew_member_id
 AND l.week_ending_date=(a.work_date+((7-EXTRACT(ISODOW FROM a.work_date)::int)%7))::date
 AND EXISTS (SELECT 1 FROM timesheet_entries x WHERE x.timesheet_id=l.id AND x.date=a.work_date))
)
SELECT e.*,e.day::text AS day,p.name AS production_name,cm.crew_trade,cm.crew_rank,p.rate_card_type,
 (SELECT value FROM app_settings WHERE key='commercial_rate_uplift_pct') AS commercial_uplift_pct
 FROM evidence e JOIN productions p ON p.id=e.production_id JOIN crew_members cm ON cm.id=e.crew_member_id
 WHERE p.deleted_at IS NULL
 ORDER BY e.day,e.production_id,e.crew_member_id
`;
const rosterSQL = `
SELECT DISTINCT pc.production_id,pc.crew_member_id,d.day::date::text AS day,p.name AS production_name,cm.crew_trade
FROM production_crew pc JOIN productions p ON p.id=pc.production_id JOIN crew_members cm ON cm.id=pc.crew_member_id
CROSS JOIN generate_series($1::date,$2::date,'1 day'::interval) AS d(day)
WHERE (pc.start_date IS NULL OR pc.start_date<=d.day::date) AND (pc.end_date IS NULL OR pc.end_date>=d.day::date)
AND p.status IN ('pre_production','active_build','strike') AND p.deleted_at IS NULL
AND cm.deleted_at IS NULL AND COALESCE(cm.is_archived,false)=false
`;
const poSQL = `
SELECT po.production_id,p.name AS production_name,po.date_of_po::text AS day,po.status,po.net_amount,po.id
FROM purchase_orders po JOIN productions p ON p.id=po.production_id
WHERE po.date_of_po BETWEEN $1::date AND $2::date
AND po.status IN ('issued','invoice_received','pending_approval','approved') AND po.deleted_at IS NULL AND p.deleted_at IS NULL
`;
const keyOf = r => [r.production_id,r.crew_member_id,r.day].join('|');
const bucket = () => ({people:new Set(),crew_days:0,ot_hours:0,provisional_pence:0,verified_pence:0,po_pending_pence:0,po_approved_pence:0,recorded:0,unrecorded:0,unpriced:0,duplicate:0});
function present(b) {
 return {headcount:b.people.size,crew_days:b.crew_days,ot_hours:Math.round(b.ot_hours*100)/100,
 provisional_labour:pounds(b.provisional_pence),verified_labour:pounds(b.verified_pence),labour:pounds(b.provisional_pence+b.verified_pence),
 po_pending:pounds(b.po_pending_pence),po_approved:pounds(b.po_approved_pence),po_total:pounds(b.po_pending_pence+b.po_approved_pence),
 recorded:b.recorded,unrecorded:b.unrecorded,unpriced:b.unpriced,duplicate:b.duplicate};
}
async function summarize({evidence,roster,pos,from,to,price}) {
 const total=bucket(),prods=new Map(),depts=new Map(),days=new Map(),prodTrades=new Map();
 for(let d=from;d<=to;d=offset(d,1)) days.set(d,bucket());
 const group=(map,id,name)=>{if(!map.has(id))map.set(id,{id,name,b:bucket()});return map.get(id).b;};
 const buckets=r=>[total,group(prods,r.production_id,r.production_name),group(depts,r.crew_trade||'Unassigned',r.crew_trade||'Unassigned'),days.get(r.day)];
 const seen=new Set(),dupes=new Set();
 for(const r of evidence){const k=keyOf(r);if(seen.has(k))dupes.add(k);seen.add(k);}
 const processed=new Set();
 for(const r of evidence){
  const k=keyOf(r);if(processed.has(k))continue;processed.add(k);
  const bs=buckets(r);
  if(dupes.has(k)){for(const b of bs)b.duplicate++;continue;}
  for(const b of bs){b.recorded++;if(r.worked){b.people.add(r.crew_member_id);b.crew_days++;}b.ot_hours+=Number(r.overtime||0);}
  if(r.worked){
   const trade=String(r.crew_trade||'Unassigned').trim();
   if(!prodTrades.has(r.production_id))prodTrades.set(r.production_id,new Map());
   const trades=prodTrades.get(r.production_id);
   if(!trades.has(trade))trades.set(trade,new Set());
   trades.get(trade).add(r.crew_member_id);
  }
  let amount;
  try {amount=await price(r);} catch {amount=null;}
  if(amount===null||!Number.isSafeInteger(amount)||amount<0){for(const b of bs)b.unpriced++;continue;}
  for(const b of bs)b[r.source==='verified'?'verified_pence':'provisional_pence']+=amount;
 }
 const rosterSeen=new Set();
 for(const r of roster){const k=keyOf(r);if(seen.has(k)||rosterSeen.has(k))continue;rosterSeen.add(k);for(const b of buckets(r))b.unrecorded++;}
 const poSeen=new Set();
 for(const r of pos){if(poSeen.has(r.id))continue;poSeen.add(r.id);const amount=pence(r.net_amount);for(const b of [total,group(prods,r.production_id,r.production_name),days.get(r.day)])b[r.status==='approved'?'po_approved_pence':'po_pending_pence']+=amount;}
 const list=m=>[...m.values()].map(({id,name,b})=>({id,name,...present(b)})).sort((a,b)=>b.labour-a.labour||a.name.localeCompare(b.name));
 return {from,to,totals:present(total),productions:list(prods).map(p=>({...p,trade_headcounts:[...(prodTrades.get(p.id)||new Map())].map(([trade,people])=>({trade,headcount:people.size}))})),departments:list(depts),days:[...days].map(([date,b])=>({date,...present(b)}))};
}
function makePricer(db) {
 const rates=new Map();
 return async r=>{
  let rate;
  if(r.source==='verified'){
   if(r.applied_daily_rate==null||r.applied_overtime_rate==null)return null;
   rate={dailyRate:Number(r.applied_daily_rate),otRate:Number(r.applied_overtime_rate),sundayRate:r.applied_sunday_rate==null?null:Number(r.applied_sunday_rate)};
  }else{
   if(!r.worked&&!Number(r.overtime))return 0;
   const week=sunday(r.day),multiplier=rateMultiplierFor(r),commercial=isCommercialCard(r);
   const k=JSON.stringify([r.crew_trade,r.crew_rank,week,multiplier,commercial]);
   if(!rates.has(k))rates.set(k,await resolveRates(db,{trade:r.crew_trade,rank:r.crew_rank,weekEndingDate:week,multiplier,commercial}));
   rate=rates.get(k);
  }
  if((r.worked&&!(rate.dailyRate>0))||(Number(r.overtime)>0&&!(rate.otRate>0)))return null;
  const row={...r,day_of_week:dayName(r.day),full_day_worked:r.worked,overtime_hours:r.overtime};
  return pence(computeTotals(normaliseEntries(null,[row]),rate,{employment_status:'paye'}).gross_total);
 };
}
async function loadDaily(db,query,now=new Date()){
 const today=ukToday(now),{from,to}=reportingRange(query,today),params=[from,to];
 const [e,r,p]=await Promise.all([db.query(labourSQL,params),db.query(rosterSQL,params),db.query(poSQL,params)]);
 const result=await summarize({evidence:e.rows,roster:r.rows,pos:p.rows,from,to,price:makePricer(db)});
 return {...result,today,generated_at:now.toISOString(),vat_basis:'ex_vat',basis:'current_records_by_work_or_po_date'};
}
async function getDailyControlRoom(req,res){
 let range;
 try{range=reportingRange(req.query);}catch(e){return res.status(400).json({error:e.message});}
 try{res.set('Cache-Control','no-store');res.json(await loadDaily(require('../config/db'),range));}
 catch(e){console.error('daily-control-room',e);res.status(500).json({error:'Daily reporting unavailable; no figures have been assumed'});}
}
module.exports={ukToday,reportingRange,summarize,makePricer,loadDaily,getDailyControlRoom};
