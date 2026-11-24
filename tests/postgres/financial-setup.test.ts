import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresInitializeChart,postgresCreatePeriod} from '../../src/lib/db/postgres-accounting';
import {PostgresFinancialSetup,trialPostgresFinancialSetup,type FinancialTrial} from '../../src/lib/db/pg-financial-setup';
import {runNextPostgresRecoveryJob} from '../../src/lib/db/pg-recovery-jobs';
import {rehearsePostgresOpeningBackup} from '../../src/lib/db/postgres-opening-backup';
import {quarantineRestore} from '../../src/lib/db/postgres-linux-recovery';
import {verifyPostgresLedgerEvidence} from '../../src/lib/db/postgres-ledger-proof';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable financial setup runner required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true,statementTimeoutMs:300000}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',owner=randomBytes(24).toString('hex'),peer=randomBytes(24).toString('hex'),accountant=randomBytes(24).toString('hex'),api=new PostgresFinancialSetup(db,schema),today=new Date().toISOString().slice(0,10);
const controls=(cash=0)=>['1000','1020','1100','1110','2000','2010','2030'].map(account_code=>({account_code,balance:account_code==='1000'?cash:0,reference:'Independent reviewed original control evidence '+account_code}));
const proposal=(cash=0)=>({action:'propose_opening',branch_id:1,mode:cash?'legacy':'new_business',cutover_date:today,memo:'Original independently reviewed opening balance',lines:cash?[{account_code:'1000',debit:cash},{account_code:'3000',credit:cash}]:[],controls:controls(cash),evidence:['Original verified cashier count and signed business opening evidence']});
const status=(code:number)=>(error:unknown)=>(error as {status?:number}).status===code;
let opening=0;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Opening branch','OPEN'),(2,'Legacy correction branch','CACHE')`);await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Proposing owner','one@opening.invalid','unused','owner',1),(2,'Independent owner','two@opening.invalid','unused','owner',1),(3,'Scoped accountant','accountant@opening.invalid','unused','accountant',2)`);
 await db.query(`INSERT INTO ${q('customers')}(id,code,last_name,branch_id) VALUES(1,'SOURCE-CUSTOMER','Legacy source',2)`);await db.query(`INSERT INTO ${q('invoices')}(id,number,type,customer_id,branch_id,status,total,paid,stock_posted) VALUES(1,'ORIGINAL-OBLIGATION','sale',1,2,'issued',100,77,1)`);await db.query(`INSERT INTO ${q('payments')}(id,invoice_id,customer_id,branch_id,number,method,direction,amount) VALUES(1,1,1,2,'ORIGINAL-CASH','cash','in',20)`);await applyPostgresMigrations(db,schema);
 for(const [token,id]of [[owner,1],[peer,2],[accountant,3]] as const)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),id,new Date(Date.now()+3600000).toISOString()]);
 await postgresInitializeChart(db,schema,owner);await postgresCreatePeriod(db,schema,owner,{name:'Actual opening period',start_date:today.slice(0,4)+'-01-01',end_date:today.slice(0,4)+'-12-31'});
});
after(async()=>{try{await db.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');}finally{await db.close();}});
it('requires complete explicit controls, real current authority and an independently approved immutable opening',async()=>{
 await assert.rejects(()=>api.command(owner,1,{...proposal(101),controls:controls(101).slice(1)},'missing-opening-controls'),status(400));
 const input=proposal(101),first=await api.command(owner,1,input,'actual-opening-proposal');opening=Number(first.id);assert.ok('status' in first);assert.equal(first.status,'proposed');assert.deepEqual(await api.command(owner,1,input,'actual-opening-proposal'),first);
 await assert.rejects(()=>api.command(owner,1,{action:'approve_opening',id:opening},'self-opening-approval'),status(409));await api.command(peer,1,{action:'approve_opening',id:opening},'independent-opening-approval');
 await assert.rejects(()=>db.query(`UPDATE ${q('accounting_opening_documents')} SET memo='Forged original evidence' WHERE id=$1`,[opening]));
 await assert.rejects(()=>api.command(owner,1,{action:'apply_opening',id:opening,confirm:true},'opening-without-real-trial'),status(409));assert.equal((await db.query(`SELECT count(*) n FROM ${q('accounting_journals')}`)).rows[0].n,'0');
});
it('binds a queued request to its exact approved document, runs a genuine archive/restore trial and posts the same opening once',async()=>{
 const queued=await api.command(owner,1,{action:'rehearse_opening',id:opening},'actual-opening-trial');assert.ok('state' in queued);assert.equal(queued.state,'queued');assert.equal((await db.query(`SELECT status FROM ${q('accounting_opening_documents')} WHERE id=$1`,[opening])).rows[0].status,'approved');
 const worker=await runNextPostgresRecoveryJob(db,schema,executeActualArchiveTrial);
 assert.equal(worker.state,'completed');assert.equal((await db.query(`SELECT count(*) n FROM ${q('accounting_journals')}`)).rows[0].n,'0','Trial must not post a source journal');
 const request={action:'apply_opening',id:opening,confirm:true},posted=await api.command(owner,1,request,'post-real-opening');assert.ok('status' in posted);assert.equal(posted.status,'posted');assert.deepEqual(await api.command(owner,1,request,'post-real-opening'),posted);assert.equal((await db.query(`SELECT count(*) n FROM ${q('accounting_journals')} WHERE state='posted'`)).rows[0].n,'1');assert.equal((await verifyPostgresLedgerEvidence(db,schema)).valid,true);
 const lines=(await db.query(`SELECT account_code,debit,credit FROM ${q('accounting_lines')} ORDER BY position`)).rows;assert.deepEqual(lines,[{account_code:'1000',debit:'101',credit:'0'},{account_code:'3000',debit:'0',credit:'101'}]);
});
async function executeActualArchiveTrial(action:string,trial?:FinancialTrial){
 assert.equal(action,'rehearse');assert.ok(trial);const expected=trial;
 const archive=await rehearsePostgresOpeningBackup(db,schema,{openingId:expected.subject_id,sourceHash:expected.source_hash,verifySource:async restored=>{await verifyPostgresMigrations(restored,schema);},applyOnRestored:async(restored,{backupHash})=>{const restoredName=String((await restored.query('SELECT current_database() name')).rows[0].name);await quarantineRestore(restored,schema,restoredName,backupHash);return trialPostgresFinancialSetup(restored,schema,expected,backupHash);}});
 return {...expected,financial_trial:true,dump_sha256:archive.backup_hash,snapshot:archive.backup_hash,restored:true,ledger_verified:archive.rehearsal.ledger.valid,source_preserved:true,planner_statistics_initialized:true,production_activated:false};
}
it('corrects only a legacy derived invoice cache after independent approval and real restored trial, preserving original receipt and obligation bytes',async()=>{
 const original=(await db.query(`SELECT row_to_json(i)::text value FROM ${q('invoices')} i WHERE id=1`)).rows[0].value,payments=(await db.query(`SELECT row_to_json(p)::text value FROM ${q('payments')} p ORDER BY id`)).rows;
 const proposed=await api.command(accountant,2,{action:'propose_correction',invoice_id:1,reason:'Original receipt proves a legacy settlement cache discrepancy'},'propose-real-correction'),id=Number(proposed.id);await assert.rejects(()=>api.command(accountant,2,{action:'approve_correction',id},'self-correction-approval'),status(403));await api.command(peer,2,{action:'approve_correction',id},'independent-correction-approval');
 await assert.rejects(()=>api.command(owner,2,{action:'apply_correction',id,confirm:true},'correction-without-restore'),status(409));
 await api.command(owner,2,{action:'rehearse_correction',id},'actual-correction-recovery');await runNextPostgresRecoveryJob(db,schema,executeActualArchiveTrial);
 assert.equal((await db.query(`SELECT paid FROM ${q('invoices')} WHERE id=1`)).rows[0].paid,'77');
 const body={action:'apply_correction',id,confirm:true},applied=await api.command(owner,2,body,'apply-real-correction');assert.ok('status' in applied);assert.equal(applied.status,'applied');assert.deepEqual(await api.command(owner,2,body,'apply-real-correction'),applied);
 const after=(await db.query(`SELECT row_to_json(i)::text value FROM ${q('invoices')} i WHERE id=1`)).rows[0].value,beforeObject=JSON.parse(original),afterObject=JSON.parse(after);assert.equal(afterObject.paid,20);assert.equal(afterObject.status,'partially_paid');delete beforeObject.paid;delete beforeObject.status;delete afterObject.paid;delete afterObject.status;assert.deepEqual(afterObject,beforeObject);assert.deepEqual((await db.query(`SELECT row_to_json(p)::text value FROM ${q('payments')} p ORDER BY id`)).rows,payments);assert.equal((await db.query(`SELECT count(*) n FROM ${q('accounting_journals')} WHERE branch_id=2`)).rows[0].n,'0');
});
it('rejects changed global source evidence, revoked independent authority and direct writes without their durable financial command',async()=>{
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(3,'Changed evidence','STALE'),(4,'Revoked approval','REVOKED'),(5,'No direct writes','DIRECT')`);
 const proposed=await api.command(owner,3,{...proposal(),branch_id:3},'stale-opening-proposal');
 await api.command(peer,3,{action:'approve_opening',id:proposed.id},'stale-opening-initial-approval');
 await db.query(`INSERT INTO ${q('bank_accounts')}(name,current_balance) VALUES('Genuine newly registered central bank',0)`);
 await assert.rejects(()=>api.command(owner,3,{action:'rehearse_opening',id:proposed.id},'reject-changed-opening'),status(409));
 await api.command(peer,3,{action:'reject_opening',id:proposed.id,reason:'Central bank evidence changed; replace the approved opening'},'audited-stale-opening-rejection');
 const replacement=await api.command(owner,3,{...proposal(),branch_id:3},'replacement-opening-proposal');assert.notEqual(replacement.id,proposed.id);
 const other=await api.command(owner,4,{...proposal(),branch_id:4},'revoked-opening-proposal');await api.command(peer,4,{action:'approve_opening',id:other.id},'approve-before-revocation');await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'finance.manage','deny')`);
 try{await assert.rejects(()=>api.command(owner,4,{action:'rehearse_opening',id:other.id},'refuse-revoked-approval'),status(409));}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=2 AND perm='finance.manage'`);}
 const count=(await db.query(`SELECT count(*) n FROM ${q('accounting_opening_documents')}`)).rows[0].n;
 await assert.rejects(()=>db.transaction(async()=>{await db.query("SELECT set_config('repaid.setup_actor','1',true),set_config('repaid.setup_operation_key','forged-direct-command',true)");await db.query(`INSERT INTO ${q('accounting_opening_documents')}(branch_id,mode,cutover_date,memo,lines_json,controls_json,evidence_json,source_hash,document_hash,proposed_by) VALUES(5,'new_business',$1,'Unapproved direct write','[]','[]','[]',$2,$2,1)`,[today,'e'.repeat(64)]);}),/durable command receipt/);
 assert.equal((await db.query(`SELECT count(*) n FROM ${q('accounting_opening_documents')}`)).rows[0].n,count);await verifyPostgresMigrations(db,schema);
});
