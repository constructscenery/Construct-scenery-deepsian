const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {recodeApprovedPO,validateRecode}=require('../services/poRecodeService');
const id='11111111-1111-1111-1111-111111111111',a='22222222-2222-2222-2222-222222222222',b='33333333-3333-3333-3333-333333333333',e='44444444-4444-4444-4444-444444444444',u='55555555-5555-5555-5555-555555555555';
const user={id:u,role:'managing_director',full_name:'Synthetic MD'};
const input=validateRecode(id,{production_id:b,expected_production_id:a,set_code:'B1',reason:'Test correction'});
test('isolated PostgreSQL recoding: exact values, rollback, audit, stale requests and restricted records',async()=>{
 if(process.env.PO_RECODE_DISPOSABLE_DATABASE!=='YES')throw Error('Disposable database required');
 const url=new URL(process.env.PO_RECODE_TEST_DATABASE_URL);
 if(url.hostname!=='127.0.0.1'||url.pathname!=='/po_recode_test')throw Error('Loopback test DB only');
 const c=new Client({connectionString:url.toString()});const d=new Client({connectionString:url.toString()});await c.connect();await d.connect();
 try {
 await c.query(`CREATE TABLE productions(id uuid primary key,name text,status text,contract_type text,deleted_at timestamptz);
 CREATE TABLE purchase_orders(id uuid primary key,production_id uuid,po_number text,status text,net_amount numeric(14,2),vat numeric(14,2),gross_amount numeric(14,2),set_code text,account_code text,date_of_po date,deleted_at timestamptz,is_archived boolean,updated_at timestamptz,approved_at timestamptz,invoice_attachment_url text);
 CREATE TABLE cost_report_entries(id uuid primary key,production_id uuid,entry_type text,source_id uuid,source_type text,net_amount numeric(14,2),vat numeric(14,2),gross_amount numeric(14,2),set_code text,account_code text,date date,deleted_at timestamptz);
 CREATE TABLE sets(production_id uuid,set_number text);
 CREATE TABLE universal_set_codes(code text,is_active boolean);
 CREATE TABLE cost_report_po_billing(source_id uuid);
 CREATE TABLE cost_report_omitted_entries(entry_id uuid);
 CREATE TABLE audit_log(id uuid default gen_random_uuid() primary key,user_id uuid,production_id uuid,action text,category text,entity_type text,entity_id text,details text,user_name text,user_role text,metadata jsonb);`);
 await c.query("INSERT INTO productions VALUES($1,'Source','active_build','on_a_price',NULL),($2,'Destination','active_build','on_a_price',NULL)",[a,b]);
 await c.query("INSERT INTO sets VALUES($1,'B1')",[b]);
 await c.query("INSERT INTO purchase_orders VALUES($1,$2,'PO-TEST','approved',100.01,20.00,120.01,'A1','TIM','2026-12-01',NULL,false,NOW(),NOW(),'synthetic.pdf')",[id,a]);
 await c.query("INSERT INTO cost_report_entries VALUES($1,$2,'supplier',$3,'purchase_order',100.01,20.00,120.01,'A1','TIM','2026-12-01',NULL)",[e,a,id]);
 const original=(await c.query('SELECT * FROM purchase_orders WHERE id=$1',[id])).rows[0];
 const tx=async(fn,commit=false)=>{await c.query('BEGIN');try{const result=await fn();await c.query(commit?'COMMIT':'ROLLBACK');return result;}catch(err){await c.query('ROLLBACK');throw err;}};
 await c.query('INSERT INTO cost_report_po_billing VALUES($1)',[id]);await assert.rejects(()=>tx(()=>recodeApprovedPO(c,id,input,user)),/billing or omission/);await c.query('DELETE FROM cost_report_po_billing');
 await assert.rejects(()=>tx(()=>recodeApprovedPO(c,id,{...input,set_code:'BAD'},user)),/set code/);
 await c.query("UPDATE cost_report_entries SET net_amount=99 WHERE id=$1",[e]);await assert.rejects(()=>tx(()=>recodeApprovedPO(c,id,input,user)),/missing, duplicated or inconsistent/);await c.query("UPDATE cost_report_entries SET net_amount=100.01 WHERE id=$1",[e]);
 await tx(()=>recodeApprovedPO(c,id,input,user));assert.equal((await c.query('SELECT production_id FROM purchase_orders WHERE id=$1',[id])).rows[0].production_id,a);assert.equal((await c.query('SELECT count(*)::int n FROM audit_log')).rows[0].n,0);
 // Two simultaneous transfers using the same expected production: second must fail after the first commits.
 await c.query('BEGIN');await d.query('BEGIN');await d.query("SET LOCAL lock_timeout='5s'");
 const changed=await recodeApprovedPO(c,id,input,user);const concurrent=recodeApprovedPO(d,id,input,user).then(()=>null,err=>err);
 await c.query('COMMIT');const rejected=await concurrent;assert.match(rejected?.message||'',/Production has changed/);await d.query('ROLLBACK');
 assert.equal(changed.production_id,b);assert.equal(changed.set_code,'B1');for(const k of ['id','po_number','status','net_amount','vat','gross_amount','invoice_attachment_url'])assert.equal(changed[k],original[k]);assert.equal(+changed.approved_at,+original.approved_at);
 const costs=(await c.query('SELECT * FROM cost_report_entries')).rows;assert.equal(costs.length,1);assert.equal(costs[0].id,e);assert.equal(costs[0].production_id,b);assert.equal(costs[0].net_amount,'100.01');assert.equal(costs[0].gross_amount,'120.01');
 const audit=(await c.query('SELECT * FROM audit_log')).rows;assert.equal(audit.length,1);assert.equal(audit[0].metadata.from_production_id,a);assert.equal(audit[0].metadata.to_production_id,b);
 // A failed audit must roll back both updates.
 await c.query('ALTER TABLE audit_log ADD CONSTRAINT reject_recode CHECK (false) NOT VALID');
 await assert.rejects(()=>tx(()=>recodeApprovedPO(c,id,{production_id:a,expected_production_id:b,set_code:null,reason:'Undo test'},user),true),/Audit record required/);
 assert.equal((await c.query('SELECT production_id FROM purchase_orders WHERE id=$1',[id])).rows[0].production_id,b);
 assert.equal((await c.query('SELECT production_id FROM cost_report_entries WHERE id=$1',[e])).rows[0].production_id,b);
 }finally{await c.end();await d.end();}
});
