import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresRelation} from '../../src/lib/db/postgres-auth';
import {PostgresCustomersRepository} from '../../src/lib/db/pg-customers';
import {createPostgresInvoice,postgresInvoicePosition} from '../../src/lib/db/pg-customer-finance';
import {postgresInitializeChart,postgresCreatePeriod} from '../../src/lib/db/postgres-accounting';
import {reviewPostgresFinancialEvent} from '../../src/lib/db/postgres-financial-events';
import {PostgresServiceCredits} from '../../src/lib/db/pg-service-credits';
import {verifyPostgresServiceCreditGuards} from '../../src/lib/db/pg-service-credit-guards';
import {verifyPostgresLedgerEvidence} from '../../src/lib/db/postgres-ledger-proof';
import {rehearsePostgresOpeningBackup} from '../../src/lib/db/postgres-opening-backup';
import {PostgresSettings} from '../../src/lib/db/pg-settings';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable service-credit PostgreSQL database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>postgresRelation(schema,name),tokens=Array.from({length:5},()=>randomBytes(24).toString('hex')),repo=new PostgresServiceCredits(db,schema),other=new PostgresServiceCredits(peer,schema),day=new Date().toISOString().slice(0,10),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
let customer=0;
before(async()=>{
 await applyPostgresMigrations(db,schema);
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Credit branch','SC1'),(2,'Foreign branch','SC2')`);
 for(const [id,role,branch]of [[1,'owner',1],[2,'owner',1],[3,'accountant',1],[4,'accountant',2]]){
  await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES($1,$2,$3,'unused',$4,$5)`,[id,'Service '+id,'service'+id+'@fixture.invalid',role,branch]);
  await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[Number(id)]),id,new Date(Date.now()+3600000).toISOString()]);
 }
 customer=(await new PostgresCustomersRepository(db,schema).create(tokens[1],1,{last_name:'Service customer'},'service-customer-seed')).id;
 await postgresInitializeChart(db,schema,tokens[1]);await postgresCreatePeriod(db,schema,tokens[1],{name:'Service year',start_date:day.slice(0,4)+'-01-01',end_date:day.slice(0,4)+'-12-31'});
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
async function invoice(key:string,total=1000,recognized=true){
 const source=await createPostgresInvoice(db,schema,tokens[1],1,{type:'sale',customer_id:customer,confirm:true,items:[{kind:'labor',name:'Actual documented labor',qty:1,unit_price:total}]},key);
 const event=(await db.query(`SELECT id FROM ${q('accounting_events')} WHERE source_type='invoice' AND source_id=$1 AND event_type='confirm'`,[String(source.id)])).rows[0];
 const amounts=(await db.query(`SELECT total,tax FROM ${q('invoices')} WHERE id=$1`,[source.id])).rows[0];
 if(recognized)await reviewPostgresFinancialEvent(db,schema,tokens[2],Number(event.id),{posting_date:day,reason:'Independent actual original revenue recognition',lines:[{account_code:'1100',debit:Number(amounts.total),customer_id:customer},{account_code:'4010',credit:Number(amounts.total)-Number(amounts.tax)},...(Number(amounts.tax)>0?[{account_code:'2020',credit:Number(amounts.tax)}]:[])]});
 const line=(await db.query(`SELECT id FROM ${q('invoice_items')} WHERE invoice_id=$1`,[source.id])).rows[0];return {...source,line:Number(line.id)};
}
const proposal=(source:{id:number;line:number},net=200)=>({action:'propose',invoice_id:source.id,reason:'Documented customer service correction',evidence_reference:'Actual customer agreement reference',lines:[{invoice_item_id:source.line,net_amount:net}],tax_amount:0});
it('posts a genuine independently approved service correction and exact opposite reversal without changing original invoice or stock',async()=>{
 const source=await invoice('service-first-invoice'),body=proposal(source),proposed=await repo.command(tokens[1],1,body,'service-first-propose');assert.equal(proposed.status,'draft');
 assert.deepEqual(await other.command(tokens[1],1,body,'service-first-propose'),proposed);
 await assert.rejects(()=>repo.command(tokens[1],1,{action:'approve',id:proposed.id},'service-self-approve'),status(403));
 await repo.command(tokens[2],1,{action:'approve',id:proposed.id},'service-first-approve');assert.equal((await postgresInvoicePosition(db,schema,source.id)).effective_total,1000);
 const posted=await repo.command(tokens[3],1,{action:'post',id:proposed.id,date:day},'service-first-post');assert.equal((await postgresInvoicePosition(db,schema,source.id)).effective_total,800);
 assert.deepEqual(await other.command(tokens[3],1,{action:'post',id:proposed.id,date:day},'service-first-post'),posted);
 const lines=(await db.query(`SELECT account_code,debit,credit,customer_id FROM ${q('accounting_lines')} WHERE journal_id=$1 ORDER BY position`,[posted.journal_id])).rows;assert.deepEqual(lines,[{account_code:'4010',debit:'200',credit:'0',customer_id:null},{account_code:'1100',debit:'0',credit:'200',customer_id:String(customer)}]);
 await assert.rejects(()=>repo.command(tokens[2],1,{action:'reverse',id:proposed.id,date:day,reason:'Independent evidence correction'},'service-original-approver-reverse'),status(409));
 const reversed=await repo.command(tokens[1],1,{action:'reverse',id:proposed.id,date:day,reason:'Independent evidence correction'},'service-first-reverse');assert.equal((await postgresInvoicePosition(db,schema,source.id)).effective_total,1000);
 const opposite=(await db.query(`SELECT account_code,debit,credit,customer_id FROM ${q('accounting_lines')} WHERE journal_id=$1 ORDER BY position`,[reversed.id])).rows;assert.deepEqual(opposite,lines.map(line=>({...line,debit:line.credit,credit:line.debit})));
 assert.equal((await db.query(`SELECT total FROM ${q('invoices')} WHERE id=$1`,[source.id])).rows[0].total,'1000');assert.equal((await db.query(`SELECT count(*) count FROM ${q('inventory_movements')}`)).rows[0].count,'0');assert.equal((await verifyPostgresLedgerEvidence(db,schema)).valid,true);
 const replacement=await repo.command(tokens[1],1,{...proposal(source,150),reason:'New independently reviewed customer decision',replaces_note_id:proposed.id},'service-reissue');assert.equal(replacement.return_id,proposed.return_id);
 await assert.rejects(()=>repo.command(tokens[1],1,{...proposal(source,100),reason:'Another documented replacement',replaces_note_id:proposed.id},'service-second-reissue'),status(409));
});
it('serializes competing approvals and enforces cumulative actual revenue, line and tax limits',async()=>{
 const source=await invoice('service-race-invoice'),first=await repo.command(tokens[1],1,proposal(source,600),'service-race-propose-a'),second=await repo.command(tokens[1],1,proposal(source,600),'service-race-propose-b');
 const outcomes=await Promise.allSettled([repo.command(tokens[2],1,{action:'approve',id:first.id},'service-race-approve-a'),other.command(tokens[2],1,{action:'approve',id:second.id},'service-race-approve-b')]);assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1);assert.equal(outcomes.filter(result=>result.status==='rejected'&&(result.reason as {status?:number}).status===409).length,1);
 await assert.rejects(()=>repo.command(tokens[1],1,proposal(source,401),'service-over-capacity'),status(409));
 await assert.rejects(()=>repo.command(tokens[1],1,{...proposal(source,10),tax_amount:1},'service-tax-without-source'),status(409));
});
it('rejects unrecognized original revenue, foreign branches, malformed lines and revoked replay permissions',async()=>{
 const pending=await invoice('service-unrecognized-invoice',100,false);await assert.rejects(()=>repo.command(tokens[1],1,proposal(pending,10),'service-no-original-journal'),status(409));
 const source=await invoice('service-authorization-invoice');await assert.rejects(()=>repo.command(tokens[4],2,proposal(source),'service-cross-branch'),status(404));
 const body=proposal(source);await assert.rejects(()=>repo.command(tokens[1],1,{...body,lines:[body.lines[0],body.lines[0]]},'service-duplicate-lines'),status(400));
 const result=await repo.command(tokens[3],1,body,'service-revoked-replay');await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(3,'finance.manage','deny')`);
 try{await assert.rejects(()=>repo.command(tokens[3],1,body,'service-revoked-replay'),status(403));}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=3 AND perm='finance.manage'`);}
 await repo.command(tokens[2],1,{action:'reject',id:result.id},'service-independent-reject');assert.equal((await db.query(`SELECT status FROM ${q('credit_notes')} WHERE id=$1`,[result.id])).rows[0].status,'void');
 const detail=await repo.read(tokens[3],1,{invoice_id:source.id});assert.equal(detail.actor_id,3);assert.equal(detail.notes?.length,1);await assert.rejects(()=>repo.read(tokens[4],2,{invoice_id:source.id}),status(404));
});
it('rejects direct rewrites and missing durable source evidence and verifies native guard integrity',async()=>{
 const source=await invoice('service-guard-invoice'),note=await repo.command(tokens[1],1,proposal(source),'service-guard-propose');
 await assert.rejects(()=>db.query(`UPDATE ${q('credit_notes')} SET amount=1 WHERE id=$1`,[note.id]));
 await assert.rejects(()=>db.query(`DELETE FROM ${q('service_credit_lines')} WHERE note_id=$1`,[note.id]));
 await assert.rejects(()=>db.transaction(async()=>{await db.query(`SELECT set_config('repaid.service_actor','2',true),set_config('repaid.service_note',$1,true),set_config('repaid.service_key','missing-current-receipt',true)`,[String(note.id)]);await db.query(`UPDATE ${q('credit_notes')} SET status='approved',approved_by=2 WHERE id=$1`,[note.id]);await db.query(`UPDATE ${q('business_returns')} SET state='credit_pending' WHERE id=$1`,[note.return_id]);}));
 await verifyPostgresServiceCreditGuards(db,schema);
 await assert.rejects(()=>db.transaction(async()=>{await db.query(`ALTER TABLE ${q('service_credit_lines')} DISABLE TRIGGER pg_service_credit_proof`);await verifyPostgresServiceCreditGuards(db,schema);}));await verifyPostgresServiceCreditGuards(db,schema);
});
it('posts exact original tax and rolls journal, header, obligation, command and receipt back after late audit failure',async()=>{
 const settings=new PostgresSettings(db,schema);await settings.save(tokens[1],{values:{vat_enabled:'1',tax_rate:'10',duty_rate:'0',round_to:'0'}},'service-tax-settings');
 try{
  const source=await invoice('service-tax-invoice'),note=await repo.command(tokens[1],1,{...proposal(source,100),tax_amount:10},'service-tax-propose');
  await repo.command(tokens[2],1,{action:'approve',id:note.id},'service-tax-approve');
  const before=(await db.query(`SELECT (SELECT count(*) FROM ${q('accounting_journals')}) journals,(SELECT count(*) FROM ${q('pg_service_credit_commands')}) commands,(SELECT count(*) FROM ${q('operation_receipts')}) receipts`)).rows[0];
  await db.query(`CREATE FUNCTION ${q('service_credit_test_fault')}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.entity='service_credit' AND NEW.action='post' THEN RAISE EXCEPTION 'Injected final service audit failure';END IF;RETURN NEW;END$$`);
  await db.query(`CREATE TRIGGER service_credit_test_fault BEFORE INSERT ON ${q('audit_logs')} FOR EACH ROW EXECUTE FUNCTION ${q('service_credit_test_fault')}()`);
  try{await assert.rejects(()=>repo.command(tokens[3],1,{action:'post',id:note.id,date:day},'service-tax-post-retry'));}finally{await db.query(`DROP TRIGGER service_credit_test_fault ON ${q('audit_logs')}`);}
  assert.deepEqual((await db.query(`SELECT (SELECT count(*) FROM ${q('accounting_journals')}) journals,(SELECT count(*) FROM ${q('pg_service_credit_commands')}) commands,(SELECT count(*) FROM ${q('operation_receipts')}) receipts`)).rows[0],before);
  assert.equal((await db.query(`SELECT status FROM ${q('credit_notes')} WHERE id=$1`,[note.id])).rows[0].status,'approved');assert.equal((await postgresInvoicePosition(db,schema,source.id)).effective_total,1100);
  const posted=await repo.command(tokens[3],1,{action:'post',id:note.id,date:day},'service-tax-post-retry');assert.equal((await postgresInvoicePosition(db,schema,source.id)).effective_total,990);
  assert.deepEqual((await db.query(`SELECT account_code,debit,credit FROM ${q('accounting_lines')} WHERE journal_id=$1 ORDER BY position`,[posted.journal_id])).rows,[{account_code:'4010',debit:'100',credit:'0'},{account_code:'2020',debit:'10',credit:'0'},{account_code:'1100',debit:'0',credit:'110'}]);
 }finally{await settings.save(tokens[1],{values:{tax_rate:'0',duty_rate:'0',round_to:'0'}},'service-tax-settings-reset');}
});
it('restores populated corrections, original sources, approvals, reversals and exact ledger evidence in a real native archive',async()=>{
 const tables=['credit_notes','service_credit_documents','service_credit_lines','pg_service_credit_commands','business_returns','accounting_events','accounting_event_reviews','accounting_journals','accounting_lines','operation_receipts','audit_logs'];
 const evidence=async(connection:typeof db)=>{const result:Record<string,{count:number;hash:string}>={};for(const table of tables){const rows=(await connection.query(`SELECT to_jsonb(source)::text value FROM ${q(table)} source ORDER BY to_jsonb(source)::text COLLATE "C"`)).rows,digest=createHash('sha256');for(const row of rows){const value=String(row.value);digest.update(Buffer.byteLength(value)+':'+value);}result[table]={count:rows.length,hash:digest.digest('hex')};}return result;};
 const original=await evidence(db);assert.ok(original.pg_service_credit_commands.count>0);
 const archive=await rehearsePostgresOpeningBackup(db,schema,{openingId:1,sourceHash:createHash('sha256').update(JSON.stringify(original)).digest('hex'),verifySource:async restored=>{assert.deepEqual(await evidence(restored),original);await verifyPostgresServiceCreditGuards(restored,schema);},applyOnRestored:async restored=>{const source=await new PostgresServiceCredits(restored,schema).read(tokens[1],1,{});assert.ok(source.invoices?.length);return {originals_and_corrections_read:true};}});
 assert.equal(archive.rehearsal.restored,true);assert.equal(archive.rehearsal.ledger.valid,true);assert.deepEqual(await evidence(db),original);
});
