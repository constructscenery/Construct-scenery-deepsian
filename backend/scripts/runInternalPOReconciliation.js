// Standalone operator-only command. Default is SELECT-only; no connection to production is automatic.
const { Client }=require('pg');
const {MANIFEST,verifyManifest,reconcile}=require('./internalPOReconciliation');
const expected=require('./internalPOReconciliation.manifest.json');
(async()=>{
 const flags=process.argv.slice(2);
 if(flags.some(f=>!['--rehearse','--apply'].includes(f))||flags.length>1)throw Error('Choose no flags (read-only), --rehearse, or --apply');
 const apply=flags.includes('--apply'),rehearse=flags.includes('--rehearse');
 if(!process.env.RECONCILIATION_DATABASE_URL)throw Error('Explicit RECONCILIATION_DATABASE_URL is required');
 if(apply&&process.env.RECONCILIATION_CONFIRM!==expected.fingerprint)throw Error('Explicit manifest confirmation required');
 if(apply&&!process.env.RECONCILIATION_BACKUP_REFERENCE)throw Error('Verified backup reference required before apply');
 if(rehearse&&process.env.RECONCILIATION_DISPOSABLE_DATABASE!=='YES')throw Error('Rehearsal is permitted only on disposable restored databases');
 const client=new Client({connectionString:process.env.RECONCILIATION_DATABASE_URL});
 await client.connect();
 try{
  if(apply||rehearse)console.log(JSON.stringify(await reconcile(client,expected,{apply}),null,2));
  else{
   await client.query('BEGIN READ ONLY');
   const {rows:[actual]}=await client.query(MANIFEST,[expected.production_id]);
   verifyManifest(actual,expected);
   await client.query('ROLLBACK');console.log(JSON.stringify({readOnly:true,actual},null,2));
  }
 }finally{await client.end();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
