'use client';
import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Search, Star, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { NAV_GROUPS } from './Sidebar';

const items = NAV_GROUPS.flatMap(g=>g.items.map(i=>({href:i.href,label:i.label,group:g.label})));
const allowed = new Set(items.map(i=>i.href));
const read = (key:string):string[] => {
  try {const value:unknown=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(value)?[...new Set(value.filter((x):x is string=>typeof x==='string'&&allowed.has(x)))].slice(0,8):[];} catch{return [];}
};
const save=(key:string,value:string[])=>{try{localStorage.setItem(key,JSON.stringify(value))}catch{/* browser storage optional */}};
export default function QuickNavigation(){
 const {user}=useAuth();
 const pathname=usePathname(),router=useRouter();
 const dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null);
 const [q,setQ]=useState(''),[recent,setRecent]=useState<string[]>([]),[fav,setFav]=useState<string[]>([]);
 // First release is MD only; do not introduce additional role routes.
 const key=user?.role==='managing_director'?'cs_workflow_v1:'+user.id:null;
 useEffect(()=>{
  if(!key){setRecent([]);setFav([]);dialog.current?.close();return;}
  setFav(read(key+':fav'));
  const current=items.filter(i=>pathname===i.href||pathname.startsWith(i.href+'/')).sort((a,b)=>b.href.length-a.href.length)[0];
  const prev=read(key+':recent');
  const next=current?[current.href,...prev.filter(x=>x!==current.href)].slice(0,5):prev;
  save(key+':recent',next);setRecent(next);
 },[key,pathname]);
 const open=()=>{setQ('');if(dialog.current&&!dialog.current.open){dialog.current.showModal();input.current?.focus();}};
 useEffect(()=>{
  if(!key)return;
  const listener=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();open();}};
  window.addEventListener('keydown',listener);return()=>window.removeEventListener('keydown',listener);
 },[key]);
 if(!key)return null;
 const query=q.trim().toLowerCase();
 const ordered=query?items.filter(i=>(i.label+' '+i.group).toLowerCase().includes(query)):[...new Set([...fav,...recent,...items.map(i=>i.href)])].map(h=>items.find(i=>i.href===h)!).filter(Boolean);
 const go=(href:string)=>{if(!allowed.has(href))return;dialog.current?.close();router.push(href);};
 const toggle=(href:string)=>{const next=fav.includes(href)?fav.filter(x=>x!==href):[href,...fav].slice(0,8);save(key+':fav',next);setFav(next);};
 return <>
  <button type="button" onClick={open} aria-label="Find a module" title="Find a module (Ctrl+K)" className="cms-icon-button min-h-10 min-w-10 rounded-lg flex items-center justify-center gap-2 px-2 text-slate-600 hover:bg-slate-100"><Search size={17}/><span className="hidden xl:inline text-xs">Find</span></button>
  <dialog ref={dialog} aria-labelledby="quick-nav-title" className="fixed inset-0 m-auto w-[min(92vw,30rem)] max-h-[80vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-slate-800 shadow-2xl backdrop:bg-black/40" onClose={()=>setQ('')}>
   <div className="flex items-center justify-between mb-3"><h2 id="quick-nav-title" className="font-semibold text-base">Find a module</h2><button type="button" aria-label="Close navigation search" onClick={()=>dialog.current?.close()} className="min-h-10 min-w-10 grid place-items-center rounded-md hover:bg-slate-100"><X size={18}/></button></div>
   <input ref={input} value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&ordered[0]){e.preventDefault();go(ordered[0].href);}}} placeholder="Search modules…" aria-label="Search modules" className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm bg-white text-slate-800"/>
   <p className="text-xs text-slate-500 my-3">{query?'Matching modules':'Favourites and recently visited first · star to pin'}</p>
   <div className="space-y-1">{ordered.map(i=><div key={i.href} className="flex items-center gap-2 rounded-lg border border-transparent hover:border-slate-200"><button type="button" onClick={()=>go(i.href)} className="flex-1 min-w-0 text-left px-3 py-2 min-h-11 rounded-lg hover:bg-slate-100"><span className="block text-sm font-medium">{i.label}</span><span className="block text-xs text-slate-500">{i.group}{recent.includes(i.href)?' · Recent':''}</span></button><button type="button" aria-label={(fav.includes(i.href)?'Unpin ':'Pin ')+i.label} aria-pressed={fav.includes(i.href)} onClick={()=>toggle(i.href)} className="min-h-11 min-w-11 grid place-items-center text-[#69466F] rounded-lg hover:bg-slate-100"><Star size={17} fill={fav.includes(i.href)?'currentColor':'none'}/></button></div>)}</div>
   {!ordered.length&&<p className="py-4 text-sm text-slate-500">No matching modules.</p>}
  </dialog>
 </>;
}
