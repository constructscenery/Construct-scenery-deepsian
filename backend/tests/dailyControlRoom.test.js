'use strict';
const {ukToday,reportingRange,summarize,makePricer}=require('../services/dailyControlRoom');
test('UK date boundary and invalid calendar ranges',()=>{
 expect(ukToday(new Date('2026-07-01T23:30:00Z'))).toBe('2026-07-02');
 expect(()=>reportingRange({from:'2026-02-30',to:'2026-03-01'},'2026-03-01')).toThrow();
 expect(()=>reportingRange({from:'2026-01-01',to:'2026-02-01'},'2026-03-01')).toThrow();
});
test('unique crew, crew-days, missing evidence and duplicate protection',async()=>{
 const row=(p,c,d,source='attendance')=>({production_id:p,production_name:p,crew_member_id:c,crew_trade:'Carpenters',day:d,source,worked:true,overtime:1});
 const a=row('a','c','2026-12-10'),b=row('b','c','2026-12-10','verified'),c=row('a','c','2026-12-11'),dup=row('a','d','2026-12-11');
 const out=await summarize({from:'2026-12-10',to:'2026-12-11',evidence:[a,b,c,dup,dup],roster:[a,row('a','missing','2026-12-11')],pos:[{id:'po',production_id:'a',production_name:'a',day:'2026-12-11',status:'approved',net_amount:'150.00'}],price:async()=>10000});
 expect(out.totals).toMatchObject({headcount:1,crew_days:3,labour:300,provisional_labour:200,verified_labour:100,po_total:150,unrecorded:1,duplicate:1});
 expect(out.days[1]).toMatchObject({labour:100,po_total:150});
});
test('verified rate snapshots, Sunday premiums and missing rate',async()=>{
 const price=makePricer({});
 const r={day:'2026-12-06',source:'verified',worked:true,overtime:0.5,applied_daily_rate:'200',applied_overtime_rate:'31.37',applied_sunday_rate:null};
 expect(await price(r)).toBe(41569);
 expect(await price({...r,applied_daily_rate:null})).toBeNull();
});

test('trade headcounts are isolated by production and exclude non-worked and duplicates',async()=>{
 const day='2026-12-11',r=(production_id,crew_member_id,crew_trade,worked=true)=>({production_id,production_name:production_id,crew_member_id,crew_trade,day,source:'attendance',worked});
 const duplicate=r('a','dup','Painters');
 const result=await summarize({from:day,to:day,evidence:[r('a','1','Carpenters'),r('a','2','Painters'),r('b','1','Carpenters'),r('b','3','Painters',false),duplicate,duplicate],roster:[],pos:[],price:async()=>10000});
 expect(result.productions.find(p=>p.id==='a').trade_headcounts).toEqual([{trade:'Carpenters',headcount:1},{trade:'Painters',headcount:1}]);
 expect(result.productions.find(p=>p.id==='b').trade_headcounts).toEqual([{trade:'Carpenters',headcount:1}]);
});
