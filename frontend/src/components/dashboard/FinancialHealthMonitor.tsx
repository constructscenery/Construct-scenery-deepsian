'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {RefreshCw,ShieldCheck,AlertCircle} from 'lucide-react';
import {financialHealthApi,type FinancialHealthReport,type FinancialHealthFinding} from '@/lib/api';
import {useAuth} from '@/contexts/AuthContext';
const labels:Record<string,string>={
 missing_po_booking:'Approved PO missing booked cost',duplicate_po_booking:'Duplicate PO cost booking',po_amount:'PO amount mismatch',po_booking_mismatch:'PO booking or allocation mismatch',timesheet_amount:'Finalised timesheet amount mismatch',labour_booking_mismatch:'Booked labour total mismatch',labour_allocation:'Booked labour allocation mismatch',cost_amount:'Cost report amount mismatch',payrun_amount:'Payroll amount mismatch',payrun_allocation:'Payroll source allocation mismatch',duplicate_timesheet:'Duplicate timesheet group',duplicate_po_number:'Duplicate live PO number'};
const count=(rows:FinancialHealthFinding[])=>rows.reduce((a,r)=>a+r.count,0);
function source(r:FinancialHealthFinding){
 const id=r.production_id?encodeURIComponent(r.production_id):'';
 if(r.rule.startsWith('payrun'))return '/pay-runs';
 if(r.rule.includes('timesheet')||r.rule.startsWith('labour'))return '/timesheets'+(id?'?production_id='+id:'');
 if(r.rule==='cost_amount')return '/cost-report'+(id?'?production_id='+id:'');
 return '/purchase-orders'+(id?'?production_id='+id:'');
}
function Findings({rows}:{rows:FinancialHealthFinding[]}){
 return <div className="divide-y divide-slate-100">{rows.map(r=><div key={r.rule+':'+r.production_id} className="flex items-center justify-between gap-3 px-4 py-2.5"><div className="min-w-0"><p className="text-sm font-medium text-slate-800">{labels[r.rule]||r.rule}</p><p className="text-xs text-slate-500 break-words">{r.production_name}{r.net!==null?' · '+Number(r.net).toLocaleString('en-GB',{style:'currency',currency:'GBP'})+' net in PO register':''}</p><Link href={source(r)} className="text-xs text-[#69466F] underline">Review source module</Link></div><span className="text-sm font-semibold tabular-nums text-amber-800">{r.count.toLocaleString('en-GB')}</span></div>)}</div>;
}
export default function FinancialHealthMonitor({refreshKey=0}:{refreshKey?:number}){
 const {user}=useAuth();
 const permitted=user?.role==='managing_director'||user?.role==='construction_accountant';
 const [report,setReport]=useState<FinancialHealthReport|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(false),[tick,setTick]=useState(0);
 useEffect(()=>{if(!permitted)return;const timer=window.setInterval(()=>setTick(v=>v+1),300000);return()=>window.clearInterval(timer)},[permitted]);
 useEffect(()=>{if(!permitted){setReport(null);return;}let active=true;setBusy(true);setError(false);financialHealthApi.get().then(r=>{if(active)setReport(r)}).catch(()=>{if(active)setError(true)}).finally(()=>{if(active)setBusy(false)});return()=>{active=false}},[permitted,user?.id,refreshKey,tick]);
 if(!permitted)return null;
 const current=report?.findings.filter(r=>r.scope!=='historical')??[],historic=report?.findings.filter(r=>r.scope==='historical')??[];
 return <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
 <div className="px-4 md:px-5 py-4 flex justify-between items-start gap-3 border-b border-slate-100"><div><h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2"><ShieldCheck size={17}/>Financial Health Monitor</h2><p className="text-xs text-slate-500 mt-1">Read-only integrity checks · open jobs first · refreshes while dashboard is open</p></div><button type="button" disabled={busy} onClick={()=>setTick(v=>v+1)} className="p-2 rounded-md hover:bg-slate-100 disabled:opacity-50" aria-label="Refresh financial health"><RefreshCw size={17} className={busy?'animate-spin':''}/></button></div>
 {error&&<p role="alert" className="p-4 text-sm text-red-700 flex gap-2"><AlertCircle size={16}/>{report?'Latest scan failed — previous results are stale.':'Checks unavailable; no assurance can be given.'}</p>}
 {!report&&!error&&<p className="p-4 text-sm text-slate-500">Checking financial records…</p>}
 {report&&<><div className="px-4 py-3 flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-600"><span><strong className={current.length?'text-amber-800':'text-slate-800'}>{count(current).toLocaleString('en-GB')}</strong> open / unallocated rule hits</span><span><strong>{count(historic).toLocaleString('en-GB')}</strong> historical rule hits</span><span>{report.rules.length} rules · {new Date(report.checked_at).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})} UK{busy?' · refreshing':''}</span></div>
 {current.length?<details className="border-t border-slate-100" open><summary className="px-4 py-3 cursor-pointer text-sm font-medium text-slate-700">Current exceptions</summary><Findings rows={current}/></details>:<p className="px-4 pb-3 text-sm text-slate-600">No current exceptions detected by these rules{error?' in the previous scan':''}.</p>}
 {historic.length>0&&<details className="border-t border-slate-100"><summary className="px-4 py-3 cursor-pointer text-sm font-medium text-slate-700">Historical items — review separately ({count(historic).toLocaleString('en-GB')})</summary><Findings rows={historic}/></details>}
 <p className="px-4 py-3 text-xs text-slate-500 border-t border-slate-100">Rule hits may overlap. Missing bookings are reporting differences, not necessarily missing money. This is not a bank/Xero reconciliation or accounting sign-off. Nothing is changed automatically.</p></>}
 </section>;
}
