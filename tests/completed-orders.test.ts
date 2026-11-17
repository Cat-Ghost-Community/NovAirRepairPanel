import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {NextRequest} from 'next/server';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'completed-orders-'));
process.env.REPAID_DATA_DIR=dir;process.env.REPAID_DEMO_MODE='0';
let db:ReturnType<typeof import('../src/lib/db/schema').getDb>;
const tokens:Record<number,string>={};
async function actor(id:number){return (await import('../src/lib/auth')).getSessionByToken(tokens[id])!;}
function request(id:number,url:string,body?:unknown){return new NextRequest('http://app.test'+url,{method:body===undefined?'GET':'POST',headers:{cookie:`repaid_session=${tokens[id]}; repaid_branch=all`,origin:'http://app.test','content-type':'application/json','idempotency-key':randomUUID()},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function ticket(branch=1,status='New'){
 const {getStatusByName}=await import('../src/lib/repair');
 const id=Number(db.prepare('INSERT INTO repair_tickets(number,branch_id,customer_id,device_id,status_id,problem) VALUES(?,?,?,?,?,?)').run('CASE-'+randomUUID(),branch,branch,branch,getStatusByName(status)!.id,'Synthetic problem').lastInsertRowid);
 return id;
}
before(async()=>{
 const {getDb}=await import('../src/lib/db/schema'),{ensureDefaultStatuses}=await import('../src/lib/repair'),{createSession}=await import('../src/lib/auth');db=getDb();ensureDefaultStatuses();
 db.exec("INSERT INTO branches(id,name,code) VALUES(1,'One','ONE'),(2,'Two','TWO');INSERT INTO customers(id,last_name,mobile,branch_id) VALUES(1,'Customer One','09123456789',1),(2,'Customer Two','09123456788',2);INSERT INTO devices(id,customer_id,branch_id,type,model,serial) VALUES(1,1,1,'mobile','Model One','SERIAL-ONE'),(2,2,2,'mobile','Model Two','SERIAL-TWO')");
 for(const [id,role,branch] of [[1,'owner',1],[2,'repair_manager',1],[3,'technician',1],[4,'repair_manager',2],[5,'reception',1],[6,'sales',1]] as const){db.prepare('INSERT INTO users(id,name,email,password_hash,role,branch_id) VALUES(?,?,?,?,?,?)').run(id,'Employee '+id,'u'+id+'@completed.invalid','unused',role,branch);tokens[id]=createSession(id);}
 db.exec("INSERT INTO branch_repair_workflows(branch_id,mode,revision,updated_by) VALUES(1,'managed',1,1),(2,'managed',1,1)");
});
after(()=>{db?.close();fs.rmSync(dir,{recursive:true,force:true});});

it('lists repair managers as workers and supports self-assignment with immutable referral evidence',async()=>{
 const {registerManagedCase}=await import('../src/lib/managed-repair'),{assignTickets,technicianOptions}=await import('../src/lib/repair-assign'),{myQueue}=await import('../src/lib/repair-assign');
 const manager=await actor(2),id=await ticket();registerManagedCase(db,id,1);
 assert(technicianOptions(manager).some(u=>u.id===2));assert(!technicianOptions(manager).some(u=>u.id===4));
 const result=assignTickets(manager,{items:[{id,expect:null,version:0,workflow_revision:1}],technician_id:2});assert.equal(result.summary.failed,0);assert.equal(result.summary.ok,1);
 assert.equal(db.prepare('SELECT technician_id FROM repair_tickets WHERE id=?').get(id)!.technician_id,2);
 const event=db.prepare('SELECT actor_id,recipient_id FROM managed_repair_events WHERE ticket_id=? ORDER BY id DESC LIMIT 1').get(id)!;assert.equal(event.actor_id,2);assert.equal(event.recipient_id,2);
 assert(myQueue(manager).not_started.some(t=>t.id===id));
 const {GET}=await import('../src/app/api/repairs/[id]/handoff/route');const response=await GET(request(2,`/api/repairs/${id}/handoff`),{params:Promise.resolve({id:String(id)})});assert.equal(response.status,200);assert((await response.json()).technicians.some((u:{id:number})=>u.id===2));
});

it('allows assigned Repair Managers to diagnose, price and hand work back without granting financial approval',async()=>{
 const {registerManagedCase,managedAction}=await import('../src/lib/managed-repair'),{changeRepairAssignment}=await import('../src/lib/repair-workflow'),{startRepair}=await import('../src/lib/repair-assign'),{canUser}=await import('../src/lib/auth');
 const manager=await actor(2),id=await ticket();registerManagedCase(db,id,1);changeRepairAssignment(db,manager,{ticketId:id,targetId:2,expect:null,version:0,workflowRevision:1});startRepair(manager,id);
 const {POST:diagnose}=await import('../src/app/api/repairs/[id]/diagnosis/route');const context={params:Promise.resolve({id:String(id)})};const response=await diagnose(request(2,`/api/repairs/${id}/diagnosis`,{diagnosis:'Actual diagnosis'}),context);assert.equal(response.status,200,await response.clone().text());
 const {POST:add}=await import('../src/app/api/repairs/[id]/items/route');const added=await add(request(2,`/api/repairs/${id}/items`,{kind:'labor',name:'Repair service',unit_price:10000}),context);assert.equal(added.status,200,await added.clone().text());
 const {POST:quote}=await import('../src/app/api/repairs/[id]/estimate/route');const quoted=await quote(request(2,`/api/repairs/${id}/estimate`,{}),context);assert.equal(quoted.status,200,await quoted.clone().text());
 const version=Number(db.prepare('SELECT version FROM managed_repair_cases WHERE ticket_id=?').get(id)!.version);managedAction(db,manager,id,{action:'submit_estimate',version,pause_timers:true},randomUUID());
 assert.equal(db.prepare('SELECT stage FROM managed_repair_cases WHERE ticket_id=?').get(id)!.stage,'manager_review');
 for(const permission of ['finance.manage','payments.create','approvals.repair_estimate','team.manage'])assert(!canUser(manager,permission));
});

it('keeps branch, inactive-target and stale-assignment protections for self-assignment',async()=>{
 const {changeRepairAssignment}=await import('../src/lib/repair-workflow'),{registerManagedCase}=await import('../src/lib/managed-repair');const id=await ticket();registerManagedCase(db,id,1);
 const manager=await actor(2),foreign=await actor(4),input={ticketId:id,targetId:4,expect:null,version:0,workflowRevision:1};assert.throws(()=>changeRepairAssignment(db,manager,input));assert.throws(()=>changeRepairAssignment(db,foreign,input));
 db.prepare('UPDATE users SET is_active=0 WHERE id=2').run();assert.throws(()=>changeRepairAssignment(db,manager,{...input,targetId:2}));db.prepare('UPDATE users SET is_active=1 WHERE id=2').run();
 changeRepairAssignment(db,manager,{...input,targetId:2});assert.throws(()=>changeRepairAssignment(db,manager,{...input,targetId:2}));
});

it('keeps owner permissions unrestricted while personal denies still apply to other roles',async()=>{
 const {canUser,effectivePermissions}=await import('../src/lib/auth');
 db.exec("INSERT INTO user_permissions(user_id,perm,effect) VALUES(1,'*','deny'),(2,'repairs.assign','deny')");
 try{assert.deepEqual(effectivePermissions('owner',1),['*']);for(const permission of ['repairs.assign','repairs.edit','finance.manage','settings.edit','audit.view'])assert(canUser(await actor(1),permission));assert(!canUser(await actor(2),'repairs.assign'));}
 finally{db.prepare('DELETE FROM user_permissions WHERE user_id IN (1,2)').run();}
});

it('automatically separates real delivery transitions from ready, cancelled and unrepairable orders',async()=>{
 const {listRepairOrders}=await import('../src/lib/repair-orders'),{transitionTicket}=await import('../src/lib/repair');const owner=await actor(1),id=await ticket(2,'Ready for Pickup');
 assert(listRepairOrders(db,owner,'all',{}).tickets.some(t=>t.id===id));assert(!listRepairOrders(db,owner,'all',{},true).tickets.some(t=>t.id===id));
 transitionTicket(id,'Delivered',1,'Synthetic confirmed delivery');
 assert(!listRepairOrders(db,owner,'all',{}).tickets.some(t=>t.id===id));assert(listRepairOrders(db,owner,'all',{},true).tickets.some(t=>t.id===id));
 for(const status of ['Cancelled','Unrepairable']){const other=await ticket(1,status);assert(!listRepairOrders(db,owner,'all',{},true).tickets.some(t=>t.id===other));assert(listRepairOrders(db,owner,'all',{}).tickets.some(t=>t.id===other));}
 assert.equal(db.prepare('SELECT COUNT(*) n FROM repair_status_history WHERE ticket_id=?').get(id)!.n,1);
});

it('scopes completed records, searches serial/mobile, filters inclusive delivery dates and clamps pages',async()=>{
 const {listRepairOrders}=await import('../src/lib/repair-orders');const owner=await actor(1),manager=await actor(2),id=await ticket(1,'Delivered');db.prepare('UPDATE repair_tickets SET delivered_at=?,delivered_by=?,technician2_id=? WHERE id=?').run('2026-11-17 23:59:59',5,2,id);
 const list=(sp:Record<string,string>={})=>listRepairOrders(db,manager,'all',sp,true);
 assert(list({q:'SERIAL-ONE',from:'2026-11-17',to:'2026-11-17',mine:'1'}).tickets.some(t=>t.id===id));assert(list({q:'09123456789'}).tickets.some(t=>t.id===id));assert(!list({to:'2026-11-16'}).tickets.some(t=>t.id===id));
 assert.equal(list({from:'2026-02-30'}).total,0);assert(list({from:'2026-11-18',to:'2026-11-17'}).invalidDates);
 assert(list().tickets.every(t=>t.branch_name==='One'));assert(listRepairOrders(db,owner,'all',{},true).tickets.some(t=>t.branch_name==='Two'));
 assert.equal(list({page:'999'}).page,list().totalPages);assert.equal(list().tickets.find(t=>t.id===id)!.delivered_by_name,'Employee 5');
 const legacy=await ticket(1,'Delivered');assert(list().tickets.some(t=>t.id===legacy&&t.delivered_at===null));
 const sales=await actor(6);assert.throws(()=>listRepairOrders(db,sales,'all',{},true));
});

it('archives customer-signed deliveries and preserves the requesting employee as delivery actor',async()=>{
 const id=await ticket(1,'Ready for Pickup'),{POST:requestSignature}=await import('../src/app/api/repairs/[id]/delivery-request/route'),{POST:sign}=await import('../src/app/api/track/delivery/route'),{default:QRCode}=await import('qrcode'),{listRepairOrders}=await import('../src/lib/repair-orders');
 const response=await requestSignature(request(1,`/api/repairs/${id}/delivery-request`,{}),{params:Promise.resolve({id:String(id)})});assert.equal(response.status,200,await response.clone().text());const token=new URL((await response.json()).tracking_url).pathname.split('/').pop();
 const signature=await QRCode.toDataURL('Synthetic customer delivery consent'),signed=await sign(request(1,'/api/track/delivery',{token,signature,signed_name:'Customer One',consent:true}));assert.equal(signed.status,200,await signed.clone().text());
 const owner=await actor(1),row=listRepairOrders(db,owner,'all',{},true).tickets.find(t=>t.id===id)!;assert(row);assert.equal(row.delivered_by_name,'Employee 1');assert(!listRepairOrders(db,owner,'all',{}).tickets.some(t=>t.id===id));
 const again=await sign(request(1,'/api/track/delivery',{token,signature,signed_name:'Customer One',consent:true}));assert.equal(again.status,200);assert.equal((await again.json()).duplicate,true);
});
