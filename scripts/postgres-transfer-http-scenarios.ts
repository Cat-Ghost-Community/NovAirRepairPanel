import assert from 'node:assert/strict';
import type {Page} from 'playwright-core';
import type {PostgresDatabase} from '../src/lib/db/postgres';
import {postgresRelation} from '../src/lib/db/postgres-auth';

type Request=(path:string,method?:string,body?:unknown,cookie?:string,key?:string)=>Promise<Response>;
export async function postgresTransferHttpAcceptance(c:{db:PostgresDatabase;schema:string;request:Request;owner:string;sender:string;recipient:string;reception:string;customerId:number;deviceId:number;check:(label:string)=>void}){
 const {db,schema,request,owner,sender,recipient,reception,customerId,deviceId,check}=c,q=(name:string)=>postgresRelation(schema,name),selected=owner+'; repaid_branch=1';
 async function read<T>(response:Response):Promise<T>{assert.equal(response.status,200,await response.clone().text());return response.json() as Promise<T>;}
 type Policy={mode:string;revision:number;supervisors:number[]};const original=await read<Policy>(await request('/api/settings/repair-workflow?branch_id=1','GET',undefined,selected));
 const money=async()=>(await db.query(`SELECT (SELECT COUNT(*) FROM ${q('payments')}) payments,(SELECT COUNT(*) FROM ${q('accounting_journals')}) journals,(SELECT COUNT(*) FROM ${q('inventory_movements')}) movements`)).rows[0],before=await money();
 const legacy=await read<Policy>(await request('/api/settings/repair-workflow','POST',{branch_id:1,mode:'legacy',revision:original.revision,supervisors:[]},selected,'http-transfer-legacy-mode'));
 try{
  const intake=await read<{id:number;number:string}>(await request('/api/repairs?branch_id=1','POST',{customer_id:customerId,device_id:deviceId,problem:'Actual native HTTP transfer source'},reception,'http-transfer-intake'));
  const assigned=await read<{summary:{ok:number}}>(await request('/api/repairs/assign','POST',{ticket_id:intake.id,technician_id:5,expect:null},selected,'http-transfer-initial-assign'));assert.equal(assigned.summary.ok,1);
  await read(await request('/api/repairs/'+intake.id+'/start','POST',{expected_work_version:0,version:1,workflow_revision:legacy.revision},sender,'http-transfer-source-accept'));
  await read(await request('/api/repairs/'+intake.id+'/time','POST',{action:'start',expected_work_version:1},sender,'http-transfer-source-timer'));
  const body={ticket_id:intake.id,to_user_id:6,note:'Actual HTTP original referrer',pause_timers:true},pending=await read<{id:number}>(await request('/api/repairs/transfers','POST',body,sender,'http-transfer-request'));
  assert.deepEqual(await read(await request('/api/repairs/transfers','POST',body,sender,'http-transfer-request')),pending);
  const inbox=await read<{pending:Array<{id:number;from_name:string;can_reply:boolean}>}>(await request('/api/repairs/transfers','GET',undefined,recipient));assert.equal(inbox.pending.find(row=>row.id===pending.id)?.from_name,'HTTP Technician One');assert.equal(inbox.pending.find(row=>row.id===pending.id)?.can_reply,true);
  assert.equal((await request('/api/repairs/transfers','PATCH',{id:pending.id,approve:true,pause_timers:true},selected,'http-transfer-forged-consent')).status,403);
  assert.equal((await request('/api/repairs/transfers','PATCH',{id:pending.id,approve:true},recipient,'http-transfer-missing-consent')).status,409);
  const decision={id:pending.id,approve:true,pause_timers:true},accepted=await read<{assignment_id:number;state:string}>(await request('/api/repairs/transfers','PATCH',decision,recipient,'http-transfer-accepted'));assert.equal(accepted.state,'accepted');assert.deepEqual(await read(await request('/api/repairs/transfers','PATCH',decision,recipient,'http-transfer-accepted')),accepted);
  const record=(await db.query(`SELECT t.technician_id,t.assignment_version,tr.initiated_by,tr.initiator_name,tr.decided_by,tr.decider_name FROM ${q('repair_tickets')} t JOIN ${q('pg_repair_transfers')} tr ON tr.ticket_id=t.id WHERE tr.id=$1`,[pending.id])).rows[0];assert.equal(record.technician_id,'6');assert.equal(record.assignment_version,'2');assert.equal(record.initiated_by,'5');assert.equal(record.decided_by,'6');assert.equal(record.initiator_name,'HTTP Technician One');assert.equal(record.decider_name,'HTTP Technician Two');
  const timer=(await db.query(`SELECT ended_at,minutes_active FROM ${q('time_entries')} WHERE ticket_id=$1`,[intake.id])).rows[0];assert.ok(timer.ended_at);assert.ok(Number(timer.minutes_active)>=1);assert.deepEqual(await money(),before);
  const history=await read<{events:Array<{kind:string;actor_name:string}>}>(await request('/api/repairs/'+intake.id+'/journey','GET',undefined,selected));assert.deepEqual(history.events.filter(row=>row.kind==='transfer').map(row=>row.actor_name),['HTTP Technician One','HTTP Technician Two']);
  check('native legacy-transfer HTTP preserves original sender, recipient consent, explicit timer closure and exact keyed replay without financial or stock changes');
  return {ticketId:intake.id};
 }finally{const current=await read<Policy>(await request('/api/settings/repair-workflow?branch_id=1','GET',undefined,selected));await read(await request('/api/settings/repair-workflow','POST',{branch_id:1,mode:original.mode,revision:current.revision,supervisors:original.supervisors},selected,'http-transfer-restore-mode'));}
}
export async function postgresTransferBrowserAcceptance(c:{page:Page;origin:string;ticketId:number;check:(label:string)=>void}){
 const {page,origin,ticketId,check}=c;await page.goto(origin+'/repairs/'+ticketId);await page.getByRole('button',{name:'مسیر تعمیر',exact:true}).click();const history=page.getByRole('dialog',{name:'مسیر تعمیر',exact:true}),requestEvent=history.getByRole('listitem').filter({hasText:'درخواست انتقال به HTTP Technician Two'}),decisionEvent=history.getByRole('listitem').filter({hasText:'درخواست انتقال پذیرفته شد'});await requestEvent.getByText('مسئول عملیات: HTTP Technician One',{exact:true}).waitFor();await decisionEvent.getByText('مسئول عملیات: HTTP Technician Two',{exact:true}).waitFor();
 for(const width of [320,375,768,1440])for(const dark of [false,true]){await page.setViewportSize({width,height:900});await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);const box=await history.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=width+1,'Transfer history bounds '+width);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);}
 await history.getByRole('button',{name:'بستن',exact:true}).click();check('real native history drawer shows original referrer and receiving technician at four screen widths in both themes');
}
