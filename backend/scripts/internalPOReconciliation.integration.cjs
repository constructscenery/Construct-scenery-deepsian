const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {MANIFEST,reconcile}=require('./internalPOReconciliation');
test('actual Postgres: exact cents, rollback rehearsal, commit, duplicate prevention, billing and prior-booking refusal',async()=>{
 if(process.env.RECONCILIATION_DISPOSABLE_DATABASE!=='YES')throw Error('Disposable database required');
 const url=new URL(process.env.RECONCILIATION_DATABASE_URL);
 if(url.pathname!=='/reconciliation_test'||url.hostname!=='127.0.0.1')throw Error('Isolated loopback test DB required');
 const c=new Client({connectionString:url.toString()});await c.connect();
 const prod='11111111-1111-1111-1111-111111111111',po='22222222-2222-2222-2222-222222222222';
 try{
 await c.query(`CREATE TABLE productions(id uuid primary key,name text,status text,contract_type text,deleted_at timestamptz);
 CREATE TABLE purchase_orders(id uuid primary key,production_id uuid,po_number text,date_of_po date,net_amount numeric(14,2),vat numeric(14,2),gross_amount numeric(14,2),set_code text,account_code text,supplier_name text,paid_from text,status text,deleted_at timestamptz,is_archived boolean,approved_at timestamptz);
 CREATE TABLE cost_report_entries(id uuid default gen_random_uuid() primary key,production_id uuid,entry_type text,source_id uuid,source_type text,set_code text,account_code text,date date,net_amount numeric(14,2),vat numeric(14,2),gross_amount numeric(14,2),supplier_name text,po_number text,payment_method text,deleted_at timestamptz);
 CREATE TABLE cost_report_po_billing(source_id uuid);
 CREATE TABLE audit_log(id uuid default gen_random_uuid() primary key,production_id uuid,action text,category text,entity_type text,entity_id text,details text,metadata jsonb);`);
 await c.query("INSERT INTO productions VALUES($1,'Construct Scenery - Internal Costs','active_build','on_a_price',NULL)",[prod]);
 await c.query("INSERT INTO purchase_orders VALUES($1,$2,'PO-TEST','2026-09-01',100.01,20.00,120.01,NULL,'TIM','Synthetic supplier','supplier_account','approved',NULL,false,NULL)",[po,prod]);
 const {rows:[actual]}=await c.query(MANIFEST,[prod]);const expected={production_id:prod,...actual};
 assert.equal(actual.n,1);assert.equal(actual.net,'100.01');
 const rehearsal=await reconcile(c,expected);assert.equal(rehearsal.committed,false);
 assert.equal((await c.query('SELECT count(*)::int n FROM cost_report_entries')).rows[0].n,0);
 await c.query('INSERT INTO cost_report_po_billing VALUES($1)',[po]);await assert.rejects(()=>reconcile(c,expected),/billing reference/);await c.query('DELETE FROM cost_report_po_billing');
 const result=await reconcile(c,expected,{apply:true});assert.equal(result.committed,true);assert.equal(result.after.net,'100.01');
 assert.equal((await c.query('SELECT count(*)::int n FROM audit_log')).rows[0].n,1);
 await assert.rejects(()=>reconcile(c,expected,{apply:true}),/Manifest changed/);
 assert.equal((await c.query('SELECT count(*)::int n FROM cost_report_entries')).rows[0].n,1);
 assert.equal((await c.query('SELECT net_amount::text n FROM purchase_orders')).rows[0].n,'100.01');
 }finally{await c.end();}
});
