import {it,before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {NextRequest} from 'next/server';

process.env.REPAID_DATA_DIR=fs.mkdtempSync(path.join(process.env.REPAID_TEST_WORKSPACE!,'intake-warranty-'));
process.env.REPAID_DEMO_MODE='0';
process.env.REPAID_ENCRYPTION_KEY='ab'.repeat(32);
let db:import('node:sqlite').DatabaseSync;
let create:typeof import('../src/app/api/warranties/route').POST,update:typeof import('../src/app/api/warranties/route').PATCH,remove:typeof import('../src/app/api/warranties/route').DELETE,list:typeof import('../src/app/api/warranties/route').GET;
let claim:typeof import('../src/app/api/warranties/claims/route').POST,changeClaim:typeof import('../src/app/api/warranties/claims/route').PATCH,removeClaim:typeof import('../src/app/api/warranties/claims/route').DELETE;
let bulk:typeof import('../src/app/api/repairs/bulk/route').POST,single:typeof import('../src/app/api/repairs/route').POST,decryptSecret:typeof import('../src/lib/repair').decryptSecret;
const tokens:Record<number,string>={};
function req(user:number,url:string,body?:Record<string,unknown>,method='POST',key=randomUUID()){
 return new NextRequest('http://intake.test'+url,{method,headers:{origin:'http://intake.test','content-type':'application/json','idempotency-key':key,cookie:'repaid_session='+tokens[user]+'; repaid_branch=1'},...(body?{body:JSON.stringify(body)}:{})});
}
async function data(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
before(async()=>{
 const {getDb}=await import('../src/lib/db/schema'),{createSession}=await import('../src/lib/auth'),repair=await import('../src/lib/repair');db=getDb();decryptSecret=repair.decryptSecret;
 ({POST:create,PATCH:update,DELETE:remove,GET:list}=await import('../src/app/api/warranties/route'));
 ({POST:claim,PATCH:changeClaim,DELETE:removeClaim}=await import('../src/app/api/warranties/claims/route'));
 ({POST:bulk}=await import('../src/app/api/repairs/bulk/route'));({POST:single}=await import('../src/app/api/repairs/route'));
 repair.ensureDefaultStatuses();
 db.exec("INSERT INTO branches(id,name,code) VALUES(1,'Main','MAIN'),(2,'Other','OTHER');INSERT INTO users(id,name,email,password_hash,role,branch_id) VALUES(1,'Original Owner','owner@intake.invalid','unused','owner',1),(2,'Reception','reception@intake.invalid','unused','reception',1),(3,'Technician','technician@intake.invalid','unused','technician',1),(4,'Foreign Manager','foreign@intake.invalid','unused','manager',2);INSERT INTO customers(id,last_name,mobile,branch_id) VALUES(1,'Customer','09123456789',1),(2,'Foreign','09123456788',2),(3,'Other local customer','09123456787',1);INSERT INTO devices(id,customer_id,branch_id,type,brand,model) VALUES(1,1,1,'mobile','Test','Existing'),(2,2,2,'mobile','Test','Foreign');INSERT INTO branch_repair_workflows(branch_id,mode,revision,updated_by) VALUES(1,'managed',1,1)");
 for(const id of [1,2,3,4])tokens[id]=createSession(id);
});
it('checks permissions and branch ownership before warranty creation and claim mutations',async()=>{
 await data(await create(req(3,'/api/warranties',{customer_id:1,days:90})),403);
 await data(await create(req(4,'/api/warranties',{customer_id:1,days:90})),404);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM warranties').get()!.n,0);
});
it('makes warranty creation replay-safe and validates periods and source identities',async()=>{
 const key=randomUUID(),body={customer_id:1,days:90,terms:'Original warranty'};
 const a=await data(await create(req(1,'/api/warranties',body,'POST',key))),b=await data(await create(req(1,'/api/warranties',body,'POST',key)));assert.equal(a.id,b.id);
 await data(await create(req(1,'/api/warranties',{...body,days:91},'POST',key)),409);
 await data(await create(req(1,'/api/warranties',{...body,days:-1})),400);
 await data(await create(req(1,'/api/warranties',{...body,start_date:'2026-02-30'})),400);
 await data(await create(req(1,'/api/warranties',{...body,customer_id:2,ticket_id:999})),404);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM warranties').get()!.n,1);
});
it('rejects stale edits and identity changes while preserving audit evidence',async()=>{
 const row=db.prepare('SELECT * FROM warranties WHERE id=1').get()!;
 await data(await update(req(2,'/api/warranties',{id:1,version:0,terms:'Not authorized'},'PATCH')),403);
 await data(await update(req(1,'/api/warranties',{id:1,version:0,customer_id:3},'PATCH')),400);
 await data(await update(req(1,'/api/warranties',{id:1,version:0,start_date:'2026-11-20',end_date:'2026-11-19'},'PATCH')),400);
 const key=randomUUID(),body={id:1,version:0,terms:'Updated conditions',covered:'Labor',excluded:'Liquid damage'};
 await data(await update(req(1,'/api/warranties',body,'PATCH',key)));await data(await update(req(1,'/api/warranties',body,'PATCH',key)));
 await data(await update(req(1,'/api/warranties',{id:1,version:0,terms:'Stale'},'PATCH')),409);
 const after=db.prepare('SELECT * FROM warranties WHERE id=1').get()!;assert.equal(after.version,1);assert.equal(after.start_date,row.start_date);assert.equal(after.terms,body.terms);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE entity='warranty' AND entity_id=1 AND action='update'").get()!.n,1);
});
it('manages claims with versioning, closing evidence, nonnegative costs and branch checks',async()=>{
 const key=randomUUID(),body={warranty_id:1,reason:'Same defect returned',cost:1000};
 const a=await data(await claim(req(2,'/api/warranties/claims',body,'POST',key))),b=await data(await claim(req(2,'/api/warranties/claims',body,'POST',key)));assert.equal(a.id,b.id);
 await data(await changeClaim(req(4,'/api/warranties/claims',{claim_id:a.id,version:0,status:'resolved',resolution:'Fixed'},'PATCH')),404);
 await data(await changeClaim(req(1,'/api/warranties/claims',{claim_id:a.id,version:0,cost:-1},'PATCH')),400);
 await data(await changeClaim(req(1,'/api/warranties/claims',{claim_id:a.id,version:0,status:'resolved'},'PATCH')),400);
 await data(await remove(req(1,'/api/warranties',{id:1,version:1,reason:'Duplicate warranty'},'DELETE')),409);
 await data(await changeClaim(req(1,'/api/warranties/claims',{claim_id:a.id,version:0,status:'resolved',resolution:'Replaced under warranty',cost:0},'PATCH')));
 await data(await changeClaim(req(1,'/api/warranties/claims',{claim_id:a.id,version:0,status:'open'},'PATCH')),409);
});
it('archives and restores warranty and claim records without deleting history or extending dates',async()=>{
 await data(await removeClaim(req(1,'/api/warranties/claims',{claim_id:1,version:1,reason:'Entered in error'},'DELETE')));
 assert(db.prepare('SELECT deleted_at FROM warranty_claims WHERE id=1').get()!.deleted_at);
 await data(await changeClaim(req(1,'/api/warranties/claims',{claim_id:1,version:2,action:'restore'},'PATCH')));
 const original=db.prepare('SELECT * FROM warranties WHERE id=1').get()!;
 await data(await remove(req(1,'/api/warranties',{id:1,version:1,reason:'Duplicate coverage'},'DELETE')));
 assert.equal((await data(await list(req(1,'/api/warranties',undefined,'GET')))).warranties.length,0);
 assert.equal((await data(await list(req(1,'/api/warranties?archived=1',undefined,'GET')))).warranties.length,1);
 await data(await claim(req(2,'/api/warranties/claims',{warranty_id:1,reason:'New archived request'})),409);
 await data(await update(req(1,'/api/warranties',{id:1,version:2,action:'restore'},'PATCH')));
 const restored=db.prepare('SELECT * FROM warranties WHERE id=1').get()!;assert.equal(restored.deleted_at,null);assert.equal(restored.end_date,original.end_date);assert.equal(restored.start_date,original.start_date);assert.equal(db.prepare('SELECT COUNT(*) n FROM warranty_claims WHERE warranty_id=1').get()!.n,1);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE entity='warranty' AND entity_id=1 AND action IN ('archive','restore')").get()!.n,2);
});
it('uses atomic normal intake for multiple devices, retaining distinct check-in and referral evidence',async()=>{
 const body={customer_id:1,devices:[{device_id:1,problem:'First distinct defect',security_type:'pin',security_value:'1234',accessories:'Cable',custom_answers:{7:'First answer'},diagnostic_fee:1000,technician_id:3},{type:'mobile',brand:'Test',model:'Second',serial:'NEW-INTEGRATED-2',problem:'Second distinct defect',security_type:'password',security_value:'second-secret',accessories:'Charger',custom_answers:{7:'Second answer'},diagnostic_fee:2000,technician_id:3}]},key=randomUUID();
 const a=await data(await bulk(req(1,'/api/repairs/bulk',body,'POST',key))),b=await data(await bulk(req(1,'/api/repairs/bulk',body,'POST',key)));assert.equal(a.group_id,b.group_id);assert.equal(a.tickets.length,2);
 const rows=db.prepare('SELECT * FROM repair_tickets WHERE group_receipt_id=? ORDER BY id').all(a.group_id);assert.equal(rows.length,2);
 for(let index=0;index<2;index++){assert.equal(rows[index].problem,body.devices[index].problem);assert.equal(decryptSecret(String(rows[index].security_value_enc)),body.devices[index].security_value);assert.equal(rows[index].accessories,body.devices[index].accessories);assert.equal(rows[index].diagnostic_fee,body.devices[index].diagnostic_fee);assert.equal(db.prepare('SELECT stage FROM managed_repair_cases WHERE ticket_id=?').get(Number(rows[index].id))!.stage,'diagnosis');assert.equal(db.prepare('SELECT COUNT(*) n FROM repair_status_history WHERE ticket_id=?').get(Number(rows[index].id))!.n,1);}
 const evidence=db.prepare("SELECT * FROM managed_repair_events WHERE ticket_id=? AND action='assign'").get(Number(rows[0].id))!;assert.equal(evidence.actor_name,'Original Owner');assert.equal(evidence.recipient_name,'Technician');assert.equal(evidence.actor_id,1);assert.equal(evidence.recipient_id,3);
 db.prepare("UPDATE users SET name='Renamed Owner' WHERE id=1").run();const {GET}=await import('../src/app/api/repairs/[id]/handoff/route');const history=await data(await GET(req(1,'/api/repairs/'+rows[0].id+'/handoff',undefined,'GET'),{params:Promise.resolve({id:String(rows[0].id)})}));assert.equal(history.history.find((event:{action:string})=>event.action==='assign').actor_name,'Original Owner');
});
it('rolls the entire intake group back if a later device is invalid and rejects duplicate devices',async()=>{
 const before=db.prepare('SELECT COUNT(*) n FROM repair_tickets').get()!.n,devicesBefore=db.prepare('SELECT COUNT(*) n FROM devices').get()!.n;
 await data(await bulk(req(1,'/api/repairs/bulk',{customer_id:1,devices:[{type:'mobile',brand:'Rollback',model:'First',serial:'ROLLBACK-NEW',problem:'first'},{device_id:2,problem:'foreign'}]})),404);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM repair_tickets').get()!.n,before);assert.equal(db.prepare('SELECT COUNT(*) n FROM devices').get()!.n,devicesBefore);
 await data(await bulk(req(1,'/api/repairs/bulk',{customer_id:1,devices:[{device_id:1,problem:'first'},{device_id:1,problem:'again'}]})),400);
});
it('makes the single-device API replay-safe without changing its response shape',async()=>{
 const body={customer_id:1,device_id:1,problem:'Single replay test'},key=randomUUID();const first=await data(await single(req(1,'/api/repairs',body,'POST',key))),retry=await data(await single(req(1,'/api/repairs',body,'POST',key)));assert.equal(first.id,retry.id);assert.equal(typeof first.number,'string');assert.equal(db.prepare('SELECT COUNT(*) n FROM repair_tickets WHERE id=?').get(first.id)!.n,1);
});
it('applies the same mandatory last-name rule to grouped intake and rolls new devices back',async()=>{
 db.prepare("INSERT INTO customers(id,first_name,branch_id) VALUES(4,'Legacy first-name-only',1)").run();
 const response=await bulk(req(1,'/api/repairs/bulk',{customer_id:4,devices:[{type:'mobile',brand:'Test',model:'Missing surname rollback',problem:'Normal defect'}]}));const result=await data(response,400);assert.match(result.error,/نام خانوادگی/);assert.equal(db.prepare("SELECT COUNT(*) n FROM devices WHERE model='Missing surname rollback'").get()!.n,0);
});
it('retains uncertain PATCH identities and separates DELETE from legacy POST identities',async()=>{
 const {postFinancial}=await import('../src/lib/financial-client'),original=globalThis.fetch,requests:Array<{method:string;key:string}>=[];let uncertain=true;
 globalThis.fetch=async(_input,options)=>{requests.push({method:String(options?.method),key:new Headers(options?.headers).get('Idempotency-Key')??''});if(uncertain){uncertain=false;throw Error('Connection lost');}return Response.json({ok:true});};
 try{const body={id:57,version:0,reason:'Test archival'};await assert.rejects(()=>postFinancial('/api/warranties',body,'PATCH'));await postFinancial('/api/warranties',body,'PATCH');assert.equal(requests[0].key,requests[1].key);await postFinancial('/api/warranties',body,'DELETE');assert.notEqual(requests[1].key,requests[2].key);await postFinancial('/api/warranties',body);assert.equal(requests[3].method,'POST');assert.notEqual(requests[2].key,requests[3].key);}finally{globalThis.fetch=original;}
});
it('does not interpret a legacy warranty without an expiry as unlimited active coverage',async()=>{
 const id=Number(db.prepare("INSERT INTO warranties(customer_id,branch_id,status) VALUES(1,1,'active')").run().lastInsertRowid);
 await data(await claim(req(2,'/api/warranties/claims',{warranty_id:id,reason:'Missing legacy validity'})),409);assert.equal(db.prepare('SELECT COUNT(*) n FROM warranty_claims WHERE warranty_id=?').get(id)!.n,0);
});
