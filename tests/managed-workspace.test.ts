import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {NextRequest} from 'next/server';import QRCode from 'qrcode';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'managed-workspace-'));process.env.REPAID_DATA_DIR=dir;process.env.REPAID_DEMO_MODE='0';
let db:ReturnType<typeof import('../src/lib/db/schema').getDb>,signature='',ticket=0;const tokens:Record<number,string>={};
function request(user:number,url:string,body?:unknown,key=randomUUID()){return new NextRequest('http://app.test'+url,{method:body===undefined?'GET':'POST',headers:{cookie:'repaid_session='+tokens[user]+'; repaid_branch=all',origin:'http://app.test','Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function state(id=ticket){return db.prepare('SELECT * FROM managed_repair_cases WHERE ticket_id=?').get(id)!;}
async function act(user:number,action:string,extra:Record<string,unknown>={},id=ticket,key=randomUUID()){
 const {POST}=await import('../src/app/api/repairs/[id]/handoff/route');return POST(request(user,'/api/repairs/'+id+'/handoff',{action,version:(await state(id))?.version,...extra},key),{params:Promise.resolve({id:String(id)})});
}
async function makeTicket(branch=1){const {POST}=await import('../src/app/api/repairs/route');const response=await POST(request(1,'/api/repairs',{customer_id:branch===1?1:2,device_id:branch===1?1:2,branch_id:branch,problem:'Synthetic diagnosis'}));if(branch!==1)throw Error('Fixture requires branch cookie');assert.equal(response.status,200,await response.clone().text());return Number((await response.json()).id);}
before(async()=>{
 const {getDb}=await import('../src/lib/db/schema'),{createSession}=await import('../src/lib/auth'),{ensureDefaultStatuses}=await import('../src/lib/repair');db=getDb();ensureDefaultStatuses();
 db.exec("INSERT INTO branches(id,name,code) VALUES(1,'One','ONE'),(2,'Two','TWO')");
 for(const [id,role,branch] of [[1,'owner',1],[2,'repair_manager',1],[3,'technician',1],[4,'technician',1],[5,'reception',1],[6,'repair_manager',2],[7,'technician',2],[8,'accountant',1],[9,'inventory',1],[10,'sales',1],[11,'manager',1]] as const){db.prepare('INSERT INTO users(id,name,email,password_hash,role,branch_id) VALUES(?,?,?,?,?,?)').run(id,'Employee '+id,'u'+id+'@managed.test','unused',role,branch);tokens[id]=createSession(id);}
 db.exec("INSERT INTO customers(id,last_name,branch_id,mobile) VALUES(1,'Customer One',1,'09123456789'),(2,'Customer Two',2,'09123456788');INSERT INTO devices(id,customer_id,branch_id,type,model) VALUES(1,1,1,'mobile','One'),(2,2,2,'mobile','Two');INSERT INTO services(id,name,price,cost) VALUES(1,'Service',10000,1000);INSERT INTO inventory_locations(id,name,branch_id,is_default) VALUES(1,'Warehouse',1,1);INSERT INTO parts(id,name,price,purchase_price,avg_cost) VALUES(1,'Part',20000,5000,5000);INSERT INTO inventory_stock(part_id,location_id,qty) VALUES(1,1,5)");
 db.prepare("INSERT INTO branch_repair_workflows(branch_id,mode,revision,updated_by) VALUES(1,'managed',1,1),(2,'managed',1,1)").run();
 signature=await QRCode.toDataURL('Synthetic managed customer consent');
});
after(()=>{db?.close();fs.rmSync(dir,{recursive:true,force:true});});
it('gives Repair Manager branch-scoped repair authority without finance, account management or internal approval',async()=>{
 const {getSessionByToken,canUser}=await import('../src/lib/auth');const manager=getSessionByToken(tokens[2])!;
 assert(canUser(manager,'repairs.assign'));assert(canUser(manager,'repairs.view'));for(const permission of ['payments.create','finance.manage','team.manage','settings.edit','approvals.repair_estimate'])assert(!canUser(manager,permission),permission);
 const {POST}=await import('../src/app/api/users/route');const response=await POST(request(1,'/api/users',{name:'New repair manager',email:'new@managed.test',password:'Synthetic-Test-Password-123',role:'repair_manager',branch_id:1}));assert.equal(response.status,201,await response.clone().text());
});
it('routes new intake to General Dashboard and assigns diagnosis only through an authorized branch manager',async()=>{
 ticket=await makeTicket();assert.equal((await state()).stage,'general');
 assert.equal((await act(3,'assign',{technician_id:3})).status,403);
 assert.equal((await act(6,'assign',{technician_id:7})).status,404);
 assert.equal((await act(2,'assign',{technician_id:7})).status,404);
 const before=Number((await state()).version);assert.equal((await act(2,'assign',{technician_id:3})).status,200);assert.equal((await state()).stage,'diagnosis');
 const {POST}=await import('../src/app/api/repairs/[id]/handoff/route');assert.equal((await POST(request(2,'/api/repairs/'+ticket+'/handoff',{action:'assign',version:before,technician_id:4}),{params:Promise.resolve({id:String(ticket)})})).status,409);
});
it('keeps diagnosis parts unconsumed, prepares an internal draft, and freezes technical writes after handoff',async()=>{
 const {POST:add}=await import('../src/app/api/repairs/[id]/items/route'),context={params:Promise.resolve({id:String(ticket)})};
 for(const body of [{kind:'part',ref_id:1},{kind:'service',ref_id:1}]){const response=await add(request(3,'/api/repairs/'+ticket+'/items',body),context);assert.equal(response.status,200,await response.clone().text());}
 assert.equal(db.prepare('SELECT qty FROM inventory_stock WHERE part_id=1').get()!.qty,5);assert.equal(db.prepare('SELECT SUM(consumed) n FROM ticket_items WHERE ticket_id=?').get(ticket)!.n,0);
 db.prepare('UPDATE repair_tickets SET diagnosis=? WHERE id=?').run('Recorded technical diagnosis',ticket);
 const {POST:quote}=await import('../src/app/api/repairs/[id]/estimate/route');const response=await quote(request(3,'/api/repairs/'+ticket+'/estimate',{}),context);assert.equal(response.status,200,await response.clone().text());
 const estimate=db.prepare('SELECT * FROM estimates WHERE ticket_id=?').get(ticket)!;assert.equal(estimate.status,'draft');assert.equal(estimate.total,30000);
 assert.equal((await act(3,'submit_estimate')).status,200);assert.equal((await state()).stage,'manager_review');
 assert.equal((await add(request(3,'/api/repairs/'+ticket+'/items',{kind:'labor',name:'Late cost',unit_price:999}),context)).status,409);
});
it('requires a higher independent approver and customer signature before repair reassignment',async()=>{
 assert.equal((await act(2,'forward',{approver_id:2})).status,400);assert.equal((await act(2,'forward',{approver_id:1})).status,200);
 assert.equal((await act(2,'approve_cost')).status,403);assert.equal((await act(2,'assign',{technician_id:3})).status,409);
 const {POST:portal}=await import('../src/app/api/track/estimate/route');const estimate=db.prepare('SELECT * FROM estimates WHERE ticket_id=?').get(ticket)!;
 assert.equal((await portal(request(1,'/api/track/estimate',{token:estimate.public_token,action:'approve',signature,signed_name:'Customer One'}))).status,409);
 assert.equal((await act(1,'approve_cost')).status,200);assert.equal((await state()).stage,'customer_approval');
 const response=await portal(request(1,'/api/track/estimate',{token:estimate.public_token,action:'approve',signature,signed_name:'Customer One'}));assert.equal(response.status,200,await response.clone().text());assert.equal((await state()).stage,'approved_queue');
 assert.equal((await act(2,'assign',{technician_id:3})).status,200);assert.equal((await state()).stage,'repair');
});
it('consumes approved parts once when repair starts, preserves timer and handoff evidence, and returns to reception',async()=>{
 const {startRepair}=await import('../src/lib/repair-assign'),{getSessionByToken}=await import('../src/lib/auth');startRepair(getSessionByToken(tokens[3])!,ticket);startRepair(getSessionByToken(tokens[3])!,ticket);
 assert.equal(db.prepare('SELECT qty FROM inventory_stock WHERE part_id=1').get()!.qty,4);assert.equal(db.prepare("SELECT COUNT(*) n FROM inventory_movements WHERE ref_type='ticket_item'").get()!.n,1);
 assert.equal((await act(3,'finish_repair',{note:'Actual repair completed'})).status,409);
 assert.equal((await act(3,'finish_repair',{note:'Actual repair completed',pause_timers:true})).status,200);assert.equal((await state()).stage,'reception');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM time_entries WHERE ticket_id=? AND ended_at IS NULL').get(ticket)!.n,0);
 assert.equal(db.prepare('SELECT s.name FROM repair_tickets t JOIN repair_statuses s ON s.id=t.status_id WHERE t.id=?').get(ticket)!.name,'Ready for Pickup');
 assert.throws(()=>db.prepare('DELETE FROM managed_repair_events WHERE ticket_id=?').run(ticket),/immutable/);
});
it('makes personal workspaces permission-scoped and keeps preferences/tasks private across employees',async()=>{
 const {GET,POST}=await import('../src/app/api/workspace/route');
 for(const user of [1,2,3,5,8,9,10,11]){const response=await GET(request(user,'/api/workspace'));assert.equal(response.status,200,await response.clone().text());const data=await response.json();if(user===2){assert(!data.access.finance);assert.deepEqual(data.invoices,[]);}if(user===5)assert(data.repairs.some((row:{id:number})=>row.id===ticket));}
 const key=randomUUID(),body={action:'create_task',title:'Only my reminder',priority:'urgent',due_date:'2026-12-01'};
 const first=await POST(request(2,'/api/workspace',body,key)),id=(await first.json()).id;assert.equal((await POST(request(2,'/api/workspace',body,key))).status,200);assert.equal(db.prepare('SELECT COUNT(*) n FROM workspace_tasks WHERE user_id=2').get()!.n,1);
 assert.equal((await POST(request(3,'/api/workspace',{action:'delete_task',id,version:0}))).status,404);
 const prefs={sections:['tasks','repairs'],pins:['general','chat'],density:'compact',sort:'oldest'};
 assert.equal((await POST(request(2,'/api/workspace',{action:'preferences',version:0,preferences:prefs}))).status,200);
 const own=await (await GET(request(2,'/api/workspace'))).json(),other=await (await GET(request(3,'/api/workspace'))).json();assert.deepEqual(own.preferences,prefs);assert.equal(other.tasks.length,0);assert.notEqual(other.preferences.density,'compact');
 assert.equal((await POST(request(2,'/api/workspace',{action:'preferences',version:0,preferences:prefs}))).status,409);
 assert.equal((await POST(request(2,'/api/workspace',{action:'preferences',version:1,preferences:{...prefs,pins:['https://bad.test']}}))).status,400);
});
it('rejects changed quote sources and revoked business approval without granting repair access',async()=>{
 const id=await makeTicket();await act(2,'assign',{technician_id:4},id);db.prepare('UPDATE repair_tickets SET diagnosis=? WHERE id=?').run('Diagnosis for second case',id);
 const {POST:add}=await import('../src/app/api/repairs/[id]/items/route'),{POST:quote}=await import('../src/app/api/repairs/[id]/estimate/route'),context={params:Promise.resolve({id:String(id)})};
 await add(request(4,'/api/repairs/'+id+'/items',{kind:'service',ref_id:1}),context);await quote(request(4,'/api/repairs/'+id+'/estimate',{}),context);
 db.prepare('UPDATE ticket_items SET unit_price=20000 WHERE ticket_id=?').run(id);assert.equal((await act(4,'submit_estimate',{},id)).status,409);db.prepare('UPDATE ticket_items SET unit_price=10000 WHERE ticket_id=?').run(id);
 await act(4,'submit_estimate',{},id);await act(2,'forward',{approver_id:1},id);await act(1,'approve_cost',{},id);
 db.prepare("INSERT INTO user_permissions(user_id,perm,effect) VALUES(1,'approvals.repair_estimate','deny')").run();
 const {POST:portal}=await import('../src/app/api/track/estimate/route'),estimate=db.prepare('SELECT public_token FROM estimates WHERE ticket_id=?').get(id)!;
 assert.equal((await portal(request(1,'/api/track/estimate',{token:estimate.public_token,action:'approve',signature,signed_name:'Customer One'}))).status,409);
 assert.equal((await state(id)).stage,'customer_approval');db.prepare("DELETE FROM user_permissions WHERE user_id=1 AND perm='approvals.repair_estimate'").run();
 assert.equal((await act(2,'recall',{note:'Business approver unavailable'},id)).status,200);
});
it('blocks direct status bypass and customer responses to a closed managed case',async()=>{
 const id=await makeTicket(),{transitionTicket}=await import('../src/lib/repair');
 assert.equal((await act(2,'assign',{technician_id:4},id)).status,200);
 assert.throws(()=>transitionTicket(id,'In Repair',1,'Attempted direct start',{bypassValidation:true}),/تأیید/);
 db.prepare('UPDATE repair_tickets SET diagnosis=? WHERE id=?').run('Closed case diagnostic record',id);
 const context={params:Promise.resolve({id:String(id)})},{POST:add}=await import('../src/app/api/repairs/[id]/items/route'),{POST:quote}=await import('../src/app/api/repairs/[id]/estimate/route');
 assert.equal((await add(request(4,'/api/repairs/'+id+'/items',{kind:'service',ref_id:1}),context)).status,200);
 assert.equal((await quote(request(4,'/api/repairs/'+id+'/estimate',{}),context)).status,200);
 for(const [user,action,body] of [[4,'submit_estimate',{}],[2,'forward',{approver_id:1}],[1,'approve_cost',{}]] as const)assert.equal((await act(user,action,body,id)).status,200);
 transitionTicket(id,'Cancelled',1,'Customer cancelled before approving quote',{bypassValidation:true});
 const {POST:portal}=await import('../src/app/api/track/estimate/route'),estimate=db.prepare('SELECT * FROM estimates WHERE ticket_id=?').get(id)!;
 const response=await portal(request(1,'/api/track/estimate',{token:estimate.public_token,action:'approve',signature,signed_name:'Customer One'}));assert.equal(response.status,409);
 assert.equal(db.prepare('SELECT status FROM estimates WHERE id=?').get(Number(estimate.id))!.status,'sent');
 assert.equal(db.prepare('SELECT s.name FROM repair_tickets t JOIN repair_statuses s ON s.id=t.status_id WHERE t.id=?').get(id)!.name,'Cancelled');
});
it('lets a branchless administrator persist only their own preferences and reminders',async()=>{
 db.prepare("INSERT INTO users(id,name,email,password_hash,role,branch_id) VALUES(20,'Global Admin','global@managed.test','unused','admin',NULL)").run();
 const {createSession}=await import('../src/lib/auth');tokens[20]=createSession(20);const {GET,POST}=await import('../src/app/api/workspace/route');
 assert.equal((await POST(request(20,'/api/workspace',{action:'create_task',title:'Global private task'}))).status,200);
 assert.equal((await POST(request(20,'/api/workspace',{action:'preferences',version:0,preferences:{sections:['tasks'],pins:[],density:'compact',sort:'priority'}}))).status,200);
 const data=await (await GET(request(20,'/api/workspace'))).json();assert.equal(data.tasks[0].title,'Global private task');assert.equal(data.preferences.density,'compact');
 assert(!(await (await GET(request(2,'/api/workspace'))).json()).tasks.some((task:{title:string})=>task.title==='Global private task'));
});
it('rolls repair start back atomically when an approved quoted part is no longer available',async()=>{
 const id=await makeTicket();assert.equal((await act(2,'assign',{technician_id:4},id)).status,200);
 db.prepare('UPDATE repair_tickets SET diagnosis=? WHERE id=?').run('Part replacement required',id);
 const context={params:Promise.resolve({id:String(id)})},{POST:add}=await import('../src/app/api/repairs/[id]/items/route'),{POST:quote}=await import('../src/app/api/repairs/[id]/estimate/route');
 assert.equal((await add(request(4,'/api/repairs/'+id+'/items',{kind:'part',ref_id:1}),context)).status,200);assert.equal((await quote(request(4,'/api/repairs/'+id+'/estimate',{}),context)).status,200);
 for(const [user,action,body] of [[4,'submit_estimate',{}],[2,'forward',{approver_id:1}],[1,'approve_cost',{}]] as const)assert.equal((await act(user,action,body,id)).status,200);
 const {POST:portal}=await import('../src/app/api/track/estimate/route'),estimate=db.prepare('SELECT public_token FROM estimates WHERE ticket_id=?').get(id)!;
 assert.equal((await portal(request(1,'/api/track/estimate',{token:estimate.public_token,action:'approve',signature,signed_name:'Customer One'}))).status,200);
 assert.equal((await act(2,'assign',{technician_id:4},id)).status,200);
 const {startRepair}=await import('../src/lib/repair-assign'),{getSessionByToken}=await import('../src/lib/auth');
 const quantity=Number(db.prepare('SELECT qty FROM inventory_stock WHERE part_id=1 AND location_id=1').get()!.qty);db.prepare('UPDATE inventory_stock SET qty=0 WHERE part_id=1 AND location_id=1').run();
 try{
  assert.throws(()=>startRepair(getSessionByToken(tokens[4])!,id));
  assert.equal(db.prepare('SELECT consumed FROM ticket_items WHERE ticket_id=?').get(id)!.consumed,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM time_entries WHERE ticket_id=?').get(id)!.n,0);
  assert.equal(db.prepare('SELECT s.name FROM repair_tickets t JOIN repair_statuses s ON s.id=t.status_id WHERE t.id=?').get(id)!.name,'Approved');
 }finally{db.prepare('UPDATE inventory_stock SET qty=? WHERE part_id=1 AND location_id=1').run(quantity);}
});
