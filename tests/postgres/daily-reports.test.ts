import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import QRCode from 'qrcode';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresDailyReports} from '../../src/lib/db/pg-daily-reports';
import {verifyPostgresDailyReportGuards} from '../../src/lib/db/pg-daily-report-guards';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native daily-report database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:5},()=>randomBytes(24).toString('hex')),owner=tokens[1],employee=tokens[2],reviewer=tokens[3],foreign=tokens[4],repo=new PostgresDailyReports(db,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected,today=new Date().toISOString().slice(0,10);let signatures:string[]=[];
before(async()=>{
 signatures=await Promise.all(['Original daily evidence','Corrected daily evidence','Final rollback evidence'].map(async text=>'data:image/png;base64,'+(await QRCode.toBuffer(text,{width:120})).toString('base64')));
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Reports one','DR1'),(2,'Reports two','DR2')`);await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','daily.owner@fixture.invalid','unused','owner',NULL),(2,'Employee','daily.employee@fixture.invalid','unused','technician',1),(3,'Delegated reviewer','daily.reviewer@fixture.invalid','unused','technician',1),(4,'Foreign employee','daily.foreign@fixture.invalid','unused','technician',2)`);await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(3,'daily_reports.review','allow')`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Daily customer',1)`);await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,model,branch_id) VALUES(1,1,'mobile','Daily device',1)`);await db.query(`INSERT INTO ${q('repair_statuses')}(id,name) VALUES(1,'Ready for Pickup')`);await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,technician_id) VALUES(1,'DAILY-1',1,1,1,1,2)`);
 await db.query(`INSERT INTO ${q('time_entries')}(ticket_id,user_id,started_at,ended_at,minutes_active) VALUES(1,2,$1,$2,30)`,[today+'T10:00:00.000Z',today+'T10:30:00.000Z']);await db.query(`INSERT INTO ${q('repair_status_history')}(ticket_id,to_status,user_id,created_at) VALUES(1,1,2,$1)`,[today+'T10:31:00.000Z']);await db.query(`INSERT INTO ${q('repair_notes')}(ticket_id,user_id,kind,body,created_at) VALUES(1,2,'private','Private employee note',$1),(1,2,'internal','Shared daily note',$1)`,[today+'T10:32:00.000Z']);
 await applyPostgresMigrations(db,schema,{targetVersion:22});const query=db.query;db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('CREATE TRIGGER repaid_daily_report_archive'))throw Error('Injected daily evidence migration failure');return query(sql,values);}) as typeof db.query;try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected daily/);}finally{db.query=query;}assert.equal((await db.query(`SELECT max(version) v FROM ${q('_repaid_migrations')}`)).rows[0].v,22);await applyPostgresMigrations(db,schema);for(let id=1;id<=4;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('reads actual activity and scoped monthly overviews without exposing another author private notes',async()=>{
 const activity=await repo.activity(employee,1,2,today);assert.equal(activity.workedMinutes,30);assert.equal(activity.ticketCount,1);assert.equal(activity.tickets[0].minutes,30);assert.equal(activity.tickets[0].estimated,false);assert.equal(activity.deliveries,1);assert.equal(activity.notes.length,2);
 for(const viewer of [reviewer,owner]){
  const reviewed=await repo.activity(viewer,1,2,today);
  assert.deepEqual(reviewed.notes.map(note=>note.body),['Shared daily note']);
 }
 const overview=await repo.overview(employee,1,2,today,today);assert.deepEqual(overview.get(today),{minutes:30,tickets:1});await assert.rejects(()=>repo.activity(foreign,2,2,today),status(403));
});
it('saves once as the author and rejects stale concurrent edits and attempts to sign for a coworker',async()=>{
 const input={report_date:today,summary:'Actual documented daily work',status:'draft',mood:4},saved=await repo.save(employee,1,input,'daily-save-once');assert.equal(saved.report.revision,0);assert.equal(saved.report.worked_minutes,30);assert.equal(saved.report.ticket_count,1);assert.deepEqual(await repo.save(employee,1,input,'daily-save-once'),saved);
 await assert.rejects(()=>repo.save(owner,1,{...input,user_id:2},'daily-owner-forgery'),status(403));const results=await Promise.allSettled([repo.save(employee,1,{...input,revision:0,summary:'First candidate report text'},'daily-edit-a'),new PostgresDailyReports(peer,schema).save(employee,1,{...input,revision:0,summary:'Other candidate report text'},'daily-edit-b')]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal(results.filter(result=>result.status==='rejected'&&result.reason.status===409).length,1);assert.equal((await db.query(`SELECT revision FROM ${q('daily_reports')} WHERE user_id=2`)).rows[0].revision,'1');
});
it('retains signed originals through fresh-signature corrections and rolls back evidence when audit fails',async()=>{
 const base={report_date:today,summary:'Signed real daily work summary',status:'submitted',mood:4},signed=await repo.save(employee,1,{...base,revision:1,signature_data:signatures[0]},'daily-sign-original');assert.equal(signed.report.revision,2);
 await assert.rejects(()=>repo.save(employee,1,{...base,revision:2,status:'draft'},'daily-signed-downgrade'),status(409));await assert.rejects(()=>repo.save(employee,1,{...base,revision:2,resign:true,signature_data:signatures[0],correction_reason:'Reviewed source correction'},'daily-same-signature'),status(409));
 const correction={...base,revision:2,resign:true,signature_data:signatures[1],correction_reason:'Reviewed source correction',summary:'Corrected daily work narrative'},corrected=await repo.save(employee,1,correction,'daily-correct-signed');assert.equal(corrected.report.revision,3);const version=(await db.query(`SELECT snapshot_json FROM ${q('daily_report_versions')} WHERE report_id=$1 AND revision=2`,[corrected.report.id])).rows[0];assert.equal(JSON.parse(String(version.snapshot_json)).signature_data,signatures[0]);
 const history=await repo.get(employee,1,new URLSearchParams({history:today}));assert(history.versions);assert.equal(history.versions.length,4);
 await db.query(`CREATE FUNCTION ${q('daily_test_failure')}() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN IF NEW.entity=''daily_report'' THEN RAISE EXCEPTION ''Injected audit failure'';END IF;RETURN NEW;END'`);await db.query(`CREATE TRIGGER daily_test_failure BEFORE INSERT ON ${q('audit_logs')} FOR EACH ROW EXECUTE FUNCTION ${q('daily_test_failure')}()`);
 try{await assert.rejects(()=>repo.save(employee,1,{...correction,revision:3,signature_data:signatures[2]},'daily-failed-correction'));assert.equal((await db.query(`SELECT revision FROM ${q('daily_reports')} WHERE user_id=2`)).rows[0].revision,'3');assert.equal((await db.query(`SELECT count(*) n FROM ${q('daily_report_versions')}`)).rows[0].n,'4');}finally{await db.query(`DROP TRIGGER daily_test_failure ON ${q('audit_logs')}`);await db.query(`DROP FUNCTION ${q('daily_test_failure')}()`);}
 await assert.rejects(()=>db.query(`UPDATE ${q('daily_report_versions')} SET reason='tampered'`));await assert.rejects(()=>db.transaction(async()=>{await db.query(`CREATE OR REPLACE FUNCTION ${q('repaid_daily_report_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS 'BEGIN RETURN NEW; END'`);await verifyPostgresDailyReportGuards(db,schema);}),/missing or altered/);assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});
it('lists submitted staff evidence in its recorded branch even after the author transfers',async()=>{
 const draft=await repo.save(foreign,2,{report_date:today,summary:'Draft stays private'},'daily-private-foreign-draft');
 const company=await repo.reviews(owner,null,{q:'Employee'});
 assert.equal(company.rows.length,1);
 assert.equal(company.rows[0].employee,'Employee');
 const report=String(company.rows[0].id),filter={report,from:today,to:today};
 await assert.rejects(()=>repo.reviews(owner,null,{report:String(draft.report.id)}),status(404));
 await assert.rejects(()=>repo.reviews(owner,2,filter),status(404));
 await assert.rejects(()=>repo.reviews(employee,1,filter),status(403));
 assert.deepEqual((await repo.reviews(reviewer,1,filter)).selected?.report.tickets.map(row=>row.number),['DAILY-1']);
 await db.query(`UPDATE ${q('users')} SET branch_id=2 WHERE id=2`);
 assert.equal((await repo.reviews(reviewer,1,filter)).selected?.report.summary,'Corrected daily work narrative');
 const archived=await repo.get(reviewer,1,new URLSearchParams({user_id:'2',history:today}));
 assert.deepEqual(archived.versions?.map(row=>row.revision),[3,2]);
 await assert.rejects(()=>repo.get(owner,2,new URLSearchParams({user_id:'2',history:today})),status(404));
});
