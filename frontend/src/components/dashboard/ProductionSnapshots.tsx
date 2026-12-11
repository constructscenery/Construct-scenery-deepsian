'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {RefreshCw,ChevronDown,Plus} from 'lucide-react';
import {dailyControlRoomApi,dashboardNewApi,type DailyControlRoomResponse,type ProductionPLResponse} from '@/lib/api';
const ukToday=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day};
const shift=(d:string,n:number)=>new Date(Date.parse(d+'T00:00:00Z')+86400000*n).toISOString().slice(0,10);
type Period='Today'|'Yesterday'|'Week'|'Month'|'Date';
const displayDate=(d:string)=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/London'});
const gbp=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('en-GB',{style:'currency',currency:'GBP',minimumFractionDigits:0,maximumFractionDigits:0});
const exact=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('en-GB',{style:'currency',currency:'GBP',minimumFractionDigits:2,maximumFractionDigits:2});
function Metric({label,value,detail,tone='text-slate-900'}:{label:string;value:number|null|undefined;detail?:string;tone?:string}){return <div className="min-w-0"><dt className="text-xs text-slate-500">{label}</dt><dd title={exact(value)} className={'text-xl md:text-2xl font-semibold tracking-tight tabular-nums break-words mt-1 '+tone}>{gbp(value)}</dd>{detail&&<p className="text-[11px] text-slate-500 mt-1">{detail}</p>}</div>}
export default function ProductionSnapshots({refreshKey=0}:{refreshKey?:number}){
 const [today,setToday]=useState(ukToday),[selected,setSelected]=useState(ukToday),[period,setPeriod]=useState<Period>('Today'),[tick,setTick]=useState(0);
 const [expandedId,setExpandedId]=useState<string|null>(null);
 const to=period==='Yesterday'?shift(today,-1):period==='Date'?selected:today;
 const from=period==='Week'?shift(today,-((new Date(today+'T00:00:00Z').getUTCDay()+6)%7)):period==='Month'?today.slice(0,8)+'01':to;
 const isRange=period==='Week'||period==='Month';
 const periodLabel=from===to?displayDate(to):displayDate(from)+' – '+displayDate(to);
 const [daily,setDaily]=useState<DailyControlRoomResponse|null>(null),[pl,setPL]=useState<ProductionPLResponse|null>(null);
 const [dailyError,setDailyError]=useState(false),[plError,setPLError]=useState(false);
 useEffect(()=>{const id=window.setInterval(()=>{setToday(ukToday());setTick(x=>x+1)},60000);return()=>window.clearInterval(id)},[]);
 useEffect(()=>{let active=true;setDailyError(false);dailyControlRoomApi.get(from,to).then(r=>{if(active)setDaily(r)}).catch(()=>{if(active)setDailyError(true)});return()=>{active=false}},[from,to,tick,refreshKey]);
 useEffect(()=>{let active=true;dashboardNewApi.productionPL().then(r=>{if(active){setPL(r);setPLError(false)}}).catch(()=>{if(active)setPLError(true)});return()=>{active=false}},[tick,refreshKey]);
 const current=daily?.from===from&&daily?.to===to?daily:null,rows=pl?.productions??[];
 const items=[...rows.map(p=>({id:p.production_id,name:p.production_name,p})),...(current?.productions??[]).filter(p=>!rows.some(r=>r.production_id===p.id)).map(p=>({id:p.id,name:p.name,p:null}))];
 return <section className="production-snapshots space-y-3">
 <header className="flex flex-wrap items-center justify-between gap-3 pb-2">
 <div><h2 className="text-xl font-semibold tracking-tight text-slate-900">Production overview</h2><p className="text-xs text-slate-500 mt-1">{periodLabel} · Ex VAT</p></div>
 <div className="flex flex-wrap items-center gap-2"><div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Reporting period">
 {(['Today','Yesterday','Week','Month','Date'] as Period[]).map(v=><button type="button" key={v} aria-pressed={period===v} onClick={()=>setPeriod(v)} className={'min-h-10 rounded-md px-3 text-sm font-medium transition-colors '+(period===v?'bg-slate-900 text-white':'text-slate-600 hover:bg-white')}>{v}</button>)}
 </div>{period==='Date'&&<input aria-label="Workforce date" type="date" max={today} value={selected} onChange={e=>{if(e.target.value&&e.target.value<=today)setSelected(e.target.value)}} className="min-h-11 rounded-lg border border-slate-200 px-2 text-sm"/>}<Link href="/productions?new=1" className="min-h-11 inline-flex items-center gap-1.5 px-3 rounded-lg text-sm font-semibold text-[#69466F] border border-slate-200 bg-white hover:bg-slate-50"><Plus size={16}/> Add job</Link><button type="button" aria-label="Refresh production snapshots" onClick={()=>setTick(x=>x+1)} className="min-h-11 min-w-11 grid place-items-center text-[#69466F]"><RefreshCw size={17}/></button></div>
 </header>
 {(dailyError||plError)&&<p role="alert" className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900">Some feeds could not refresh. Available figures may be from their last successful refresh; unavailable values are shown as —.</p>}
 {!items.length&&<p role="status" className="text-sm p-4 text-slate-500">{pl&&current?'No productions returned.':'Loading production snapshots…'}</p>}
 <div className="snapshot-accordion flex flex-col gap-2">
 {items.map(({id,name,p})=>{
 const d=current?.productions.find(x=>x.id===id),known=!!d&&d.recorded>0,partial=!!d&&(d.unrecorded>0||d.duplicate>0||d.unpriced>0);
 const count=(trade:string)=>known&&d?.trade_headcounts?d.trade_headcounts.filter(x=>x.trade.toLowerCase()===trade).reduce((a,x)=>a+x.headcount,0):null;
 const cost=p?Math.round((p.labour_charged+p.materials_charged)*100)/100:null,budget=p?.budget_revenue,remaining=budget!=null&&cost!=null?Math.round((budget-cost)*100)/100:null,ratio=budget!=null&&budget>0&&cost!=null?100*cost/budget:null;
 const expanded=expandedId===id;
 return <article key={id} className="snapshot-card min-w-0 bg-white border border-slate-200 rounded-xl overflow-hidden">
 <h3 className="m-0"><button type="button" id={'job-header-'+id} aria-expanded={expanded} aria-controls={'job-panel-'+id} onClick={()=>setExpandedId(v=>v===id?null:id)} className="job-toggle w-full min-h-16 flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#69466F]">
 <span className="min-w-0"><span className="block text-base font-semibold text-slate-900 break-words">{name}</span> </span>
 <span className="flex items-center gap-3 shrink-0">{ratio!=null&&<span className={'text-xs font-medium tabular-nums '+(ratio>100?'text-red-700':ratio>=85?'text-amber-700':'text-slate-500')}>{Math.round(ratio)}% used</span>}<ChevronDown aria-hidden="true" size={18} className={'text-slate-500 transition-transform '+(expanded?'rotate-180':'')}/></span>
 </button></h3>
 <div id={'job-panel-'+id} role="region" aria-labelledby={'job-header-'+id} hidden={!expanded} className="job-panel border-t border-slate-100 p-4">
 <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,0.8fr)] gap-5">
 <div className="space-y-3 min-w-0">
 <div className="flex items-center justify-between gap-2 text-xs text-slate-500"><span className="font-medium">{isRange?'Unique crew in period':'Crew on site'}</span>{isRange&&<span className="tabular-nums">{known?d!.crew_days+' crew-days':'—'}</span>}</div>
 <dl className="grid grid-cols-3 gap-x-3 gap-y-4">{[['Total crew',known?d!.headcount:null],['Carpenters',count('carpenters')],['Painters',count('painters')],['Riggers',count('riggers')],['Stags',count('stagehands')]].map(([label,n])=><div key={String(label)} className="min-w-0"><dt className="text-xs text-slate-600">{label}</dt><dd className="text-2xl md:text-3xl font-semibold tracking-tight tabular-nums text-slate-900 mt-1">{n??'—'}</dd></div>)}</dl>
 {!known?<p className="text-xs text-amber-800">Attendance not recorded or unavailable — not assumed zero.</p>:partial?<p className="text-xs text-amber-800">Partial records · {d!.unrecorded} unmarked, {d!.duplicate} duplicate, {d!.unpriced} unpriced. <Link href="/attendance" className="underline">Review attendance</Link></p>:null}
 </div>
 <div className="space-y-3 min-w-0 xl:border-l xl:border-slate-100 xl:pl-5 border-t border-slate-100 pt-3 xl:border-t-0 xl:pt-0"><div><p className="text-xs text-slate-500 font-medium mb-3">Job to date · current budget</p><dl className="grid grid-cols-2 gap-x-4 gap-y-4"><Metric label="Total budget" value={budget}/><Metric label="Costs to date" value={cost} detail="Includes commitments"/><Metric label="Total POs" value={p?.po_total_all} detail={p?.po_count==null?'Live orders':p.po_count+' live orders'}/><Metric label="Budget remaining" value={remaining} detail="After captured costs" tone={remaining!=null&&remaining<0?'text-red-700':'text-[#69466F]'}/></dl></div>
 {ratio!=null&&<div role="img" aria-label={Math.round(ratio)+' percent of budget consumed'} className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className={'h-full rounded-full '+(ratio>100?'bg-red-600':ratio>=85?'bg-amber-500':'bg-[#69466F]')} style={{width:Math.min(100,Math.max(0,ratio))+'%'}}/></div>}
 </div>
 <div className="min-w-0 xl:border-l xl:border-slate-100 xl:pl-5 border-t border-slate-100 pt-3 xl:border-t-0 xl:pt-0"><p className="text-xs font-medium text-slate-500 mb-2">{isRange?(period==='Week'?'Week to date':'Month to date'):'Selected day'} · captured activity</p><dl className="grid grid-cols-2 gap-3"><Metric label="Labour" value={known&&d!.unpriced<d!.recorded?d!.labour:null}/><Metric label="POs raised" value={d?.po_total} detail="By order date"/></dl></div>
 </div>
 <nav aria-label={'Quick links for '+name} className="flex flex-wrap gap-x-4 gap-y-2 mt-3 text-xs font-semibold text-[#69466F]"><Link href={'/productions/'+encodeURIComponent(id)} className="py-2 underline">Production ↗</Link><Link href={'/timesheets?production_id='+encodeURIComponent(id)} className="py-2 underline">Timesheets ↗</Link><Link href={'/purchase-orders?production_id='+encodeURIComponent(id)} className="py-2 underline">Purchase orders ↗</Link><Link href={'/cost-report?production_id='+encodeURIComponent(id)} className="py-2 underline">Cost report ↗</Link></nav>
 <details className="mt-4 border-t border-slate-100 pt-2 text-xs text-slate-600"><summary className="cursor-pointer min-h-9 flex items-center font-semibold text-[#69466F]">Financial breakdown & source basis</summary><dl className="grid grid-cols-2 gap-2"><div>Labour: {exact(p?.labour_charged)}</div><div>Job POs: {exact(p?.materials_po)}</div><div>Hire: {exact(p?.materials_hire)}</div><div>Separate management: {exact(p?.management_costs)}</div><div>Selected-period labour: {known?exact(d?.labour):'—'}</div><div>Selected-period POs: {exact(d?.po_total)}</div></dl><p className="mt-2">Budget uses agreed price or cost-plus budget. Costs include live labour, POs and hire, excluding separately reported management costs. Total POs includes management orders; do not subtract it again. Not cash paid or final profit.</p></details>
 </div></article>})}</div>
 <p className="text-xs text-slate-500">Unique crew counted once per production in the selected period. Crew-days count each worked day. Current job budget and cost totals do not change with the period selector. Refreshes every minute. {pl?'Finance updated '+new Date(pl.generated_at).toLocaleTimeString('en-GB',{timeZone:'Europe/London'})+' UK.':''} {current?'Workforce updated '+new Date(current.generated_at).toLocaleTimeString('en-GB',{timeZone:'Europe/London'})+' UK.':''}</p>
 </section>
}
