import type {DatabaseSync} from 'node:sqlite';
import {canUser,type Session} from './auth';
import {activeBranch} from './branch';
import {HttpError,requirePerm} from './api';
import {atomic} from './db/transaction';
import {operationHash,operationKey} from './operation-identity';
import {notificationScope} from './notification-delivery';
import {WORKSPACE_LINKS,DEFAULT_WORKSPACE,workspacePreferences,type WorkspaceModel} from './workspace-shared';
import {MANAGED_STAGES} from './managed-repair-shared';
import {INVOICE_BALANCES_CTE} from './payment-state';
type Row=Record<string,unknown>;
function identity(db:DatabaseSync,session:Session){
 const actor=db.prepare('SELECT is_active,role,branch_id FROM users WHERE id=?').get(session.user.id);
 if(!actor||actor.is_active!==1||actor.role!==session.user.role||actor.branch_id!==session.user.branch_id||activeBranch(session).branchId===-1)throw new HttpError(403,'حساب کاربری یا شعبهٔ فعال معتبر نیست.');
 requirePerm(session,'dashboard.view');
}
export function workspaceData(db:DatabaseSync,session:Session,cookie:string|undefined,query:Record<string,string>){
 identity(db,session);const scope=activeBranch(session,cookie),branch=scope.branchId,uid=session.user.id;
 const saved=db.prepare('SELECT settings,version FROM workspace_preferences WHERE user_id=?').get(uid);
 let preferences=DEFAULT_WORKSPACE;try{if(saved)preferences=workspacePreferences(JSON.parse(String(saved.settings)));}catch{throw new HttpError(409,'تنظیمات کارتابل نیازمند بازنشانی معتبر است.');}
 const page=Math.max(1,Math.min(100000,Number(query.page??1)));if(!Number.isSafeInteger(page))throw new HttpError(400,'صفحه معتبر نیست.');
 const search=String(query.q??'').trim();if(search.length>100)throw new HttpError(400,'عبارت جستجو بیش از حد طولانی است.');
 const stage=query.stage??'';if(stage&&!Object.hasOwn(MANAGED_STAGES,stage))throw new HttpError(400,'مرحلهٔ پرونده معتبر نیست.');
 const view=query.view??'actionable';if(!['actionable','following'].includes(view))throw new HttpError(400,'نمای کارتابل معتبر نیست.');
 const canAssign=canUser(session,'repairs.assign'),reception=canUser(session,'repairs.deliver');
 const managerSql=`(${canAssign?1:0}=1 AND (? IN ('owner','admin') OR t.branch_id=? AND (? IN ('manager','repair_manager') OR EXISTS(SELECT 1 FROM repair_workflow_supervisors supervisor WHERE supervisor.user_id=? AND supervisor.branch_id=t.branch_id))))`;
 const controllerParams=[session.user.role,session.user.branch_id,session.user.role,uid];
 const tech=view==='following'?"(t.technician_id=? OR t.technician2_id=?)":"((t.technician_id=? OR t.technician2_id=?) AND (m.stage IS NULL OR m.stage IN ('diagnosis','repair')))";
 const managerStages=view==='following'?"m.manager_id=?":`(m.stage IN ('general','manager_review','approved_queue') AND (m.manager_id IS NULL OR m.manager_id=? OR NOT EXISTS(SELECT 1 FROM users old WHERE old.id=m.manager_id AND old.is_active=1 AND old.branch_id=t.branch_id)))`;
 const ownerStage=view==='following'?"m.approver_id=?":"(m.approver_id=? AND m.stage='owner_review')";
 const access=`(? IS NULL OR t.branch_id=?) AND s.category!='closed' AND (${tech} OR ${ownerStage} OR (${managerSql} AND (${managerStages} OR m.stage IS NULL AND t.technician_id IS NULL)) OR (?=1 AND (m.stage='reception' OR m.stage IS NULL AND s.name='Ready for Pickup')))`;
 const params=[branch,branch,uid,uid,uid,...controllerParams,uid,reception?1:0];
 const filter=`${access} AND (?='' OR m.stage=?) AND (?='' OR t.number LIKE ? OR c.last_name LIKE ? OR COALESCE(d.model,'') LIKE ?)`;
 const values=[...params,stage,stage,search,...Array(3).fill('%'+search+'%')];
 const from='FROM repair_tickets t JOIN repair_statuses s ON s.id=t.status_id JOIN customers c ON c.id=t.customer_id JOIN devices d ON d.id=t.device_id LEFT JOIN managed_repair_cases m ON m.ticket_id=t.id';
 let repairs:WorkspaceModel['repairs']=[],repairTotal=0;
 if(canUser(session,'repairs.view')){
  repairTotal=Number(db.prepare(`SELECT COUNT(*) n ${from} WHERE ${filter}`).get(...values)?.n??0);
  const order=preferences.sort==='oldest'?'t.created_at,t.id':preferences.sort==='recent'?'t.id DESC':"CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,CASE WHEN t.estimated_completion<datetime('now') THEN 0 ELSE 1 END,t.created_at,t.id";
  repairs=db.prepare(`SELECT t.id,t.number,t.priority,t.estimated_completion,t.created_at,t.technician_id,t.technician2_id,m.stage,m.version,m.manager_id,m.approver_id,s.name status,c.first_name,c.last_name,c.salutation,d.model,d.brand,b.name branch_name ${from} JOIN branches b ON b.id=t.branch_id WHERE ${filter} ORDER BY ${order} LIMIT 20 OFFSET ?`).all(...values,(page-1)*20) as WorkspaceModel['repairs'];
 }
 const notices=notificationScope(session,branch);
 const notificationCount=Number(db.prepare(`SELECT COUNT(*) n FROM notifications n WHERE ${notices.sql} AND COALESCE(n.read,0)=0`).get(...notices.params)?.n??0);
 const notifications=db.prepare(`SELECT n.id,n.title,n.body,n.link,n.created_at FROM notifications n WHERE ${notices.sql} AND COALESCE(n.read,0)=0 ORDER BY n.id DESC LIMIT 15`).all(...notices.params) as WorkspaceModel['notifications'];
 const tasks=db.prepare('SELECT id,title,due_date,priority,done,version FROM workspace_tasks WHERE user_id=? ORDER BY done,CASE priority WHEN \'urgent\' THEN 0 ELSE 1 END,COALESCE(due_date,\'9999-12-31\'),id DESC LIMIT 100').all(uid) as WorkspaceModel['tasks'];
 const taskCount=Number(db.prepare('SELECT COUNT(*) n FROM workspace_tasks WHERE user_id=? AND done=0').get(uid)?.n??0);
 let invoices:WorkspaceModel['invoices']=[],invoiceCount=0,stock:WorkspaceModel['stock']=[],stockCount=0,purchases:WorkspaceModel['purchases']=[],purchaseCount=0,appointments:WorkspaceModel['appointments']=[],appointmentCount=0;
 if(canUser(session,'invoices.view')){
  const where="status NOT IN ('draft','cancelled') AND total>settled_paid AND COALESCE(type,'repair')!='purchase' AND (? IS NULL OR branch_id=?)";
  invoiceCount=Number(db.prepare(`${INVOICE_BALANCES_CTE} SELECT COUNT(*) n FROM invoice_balances WHERE ${where}`).get(branch,branch)?.n??0);
  invoices=db.prepare(`${INVOICE_BALANCES_CTE} SELECT id,number,due_date,status FROM invoice_balances WHERE ${where} ORDER BY COALESCE(due_date,'9999-12-31'),id LIMIT 15`).all(branch,branch) as WorkspaceModel['invoices'];
 }
 if(canUser(session,'inventory.view')){
  const sql="FROM parts p LEFT JOIN inventory_stock i ON i.part_id=p.id AND (? IS NULL OR i.location_id IN(SELECT id FROM inventory_locations WHERE branch_id=?)) WHERE p.is_active=1 GROUP BY p.id HAVING COALESCE(SUM(i.qty),0)<=MAX(COALESCE(p.reorder_point,0),COALESCE(p.min_stock,0)) AND MAX(COALESCE(p.reorder_point,0),COALESCE(p.min_stock,0))>0";
  stockCount=Number(db.prepare(`SELECT COUNT(*) n FROM(SELECT p.id ${sql})`).get(branch,branch)?.n??0);
  stock=db.prepare(`SELECT p.id,p.name,COALESCE(SUM(i.qty),0) qty ${sql} ORDER BY qty,p.id LIMIT 15`).all(branch,branch) as WorkspaceModel['stock'];
 }
 if(canUser(session,'purchasing.view')){
  const where="status IN ('draft','sent','partially_received') AND (? IS NULL OR branch_id=?)";
  purchaseCount=Number(db.prepare(`SELECT COUNT(*) n FROM purchase_orders WHERE ${where}`).get(branch,branch)?.n??0);
  purchases=db.prepare(`SELECT id,number,expected_date,status FROM purchase_orders WHERE ${where} ORDER BY COALESCE(expected_date,'9999-12-31'),id LIMIT 15`).all(branch,branch) as WorkspaceModel['purchases'];
 }
 if(canUser(session,'appointments.view')){
  const where="status IN ('requested','confirmed') AND (? IS NULL OR branch_id=?)";
  appointmentCount=Number(db.prepare(`SELECT COUNT(*) n FROM appointments WHERE ${where}`).get(branch,branch)?.n??0);
  appointments=db.prepare(`SELECT id,preferred_at,status FROM appointments WHERE ${where} ORDER BY preferred_at,id LIMIT 15`).all(branch,branch) as WorkspaceModel['appointments'];
 }
 const links=WORKSPACE_LINKS.filter(link=>canUser(session,link.perm));
 return {user:{id:uid,name:session.user.name,role:session.user.role},preferences,preferenceVersion:Number(saved?.version??0),links,pinned:preferences.pins.map(pin=>links.find(link=>link.id===pin)).filter((link):link is (typeof links)[number]=>link!==undefined),repairs,repairTotal,page,pages:Math.max(1,Math.ceil(repairTotal/20)),view,q:search,stage,tasks,taskCount,notifications,notificationCount,invoices,invoiceCount,stock,stockCount,purchases,purchaseCount,appointments,appointmentCount,access:{repairs:canUser(session,'repairs.view'),finance:canUser(session,'invoices.view'),inventory:canUser(session,'inventory.view')||canUser(session,'purchasing.view'),appointments:canUser(session,'appointments.view')}};
}
export function writeWorkspace(db:DatabaseSync,session:Session,input:Row,key:unknown){return atomic(db,()=>{
 identity(db,session);const uid=session.user.id;
 const operation=operationKey(key),hash=operationHash(input),prior=db.prepare('SELECT request_hash,result_json FROM workspace_operations WHERE user_id=? AND operation_key=?').get(uid,operation);
 if(prior){if(prior.request_hash!==hash)throw new HttpError(409,'شناسهٔ درخواست برای عملیات دیگری استفاده شده است.');return JSON.parse(String(prior.result_json));}
 const work=()=>{
  if(input.action==='preferences'){
   const preferences=workspacePreferences(input.preferences),before=db.prepare('SELECT version FROM workspace_preferences WHERE user_id=?').get(uid);
   if(input.version!==Number(before?.version??0))throw new HttpError(409,'تنظیمات در پنجرهٔ دیگری تغییر کرده است؛ تازه کنید.');
   db.prepare('INSERT INTO workspace_preferences(user_id,settings,version) VALUES(?,?,1) ON CONFLICT(user_id) DO UPDATE SET settings=excluded.settings,version=version+1').run(uid,JSON.stringify(preferences));return {ok:true};
  }
  if(input.action==='create_task'){
   const title=typeof input.title==='string'?input.title.trim():'';if(!title||title.length>200)throw new HttpError(400,'عنوان کار بین ۱ تا ۲۰۰ نویسه باشد.');
   const due=input.due_date==null||input.due_date===''?null:String(input.due_date);
   if(due&&(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due))||new Date(due).toISOString().slice(0,10)!==due))throw new HttpError(400,'تاریخ کار معتبر نیست.');
   const priority=input.priority??'normal';if(!['normal','urgent'].includes(String(priority)))throw new HttpError(400,'اولویت کار معتبر نیست.');
   if(Number(db.prepare('SELECT COUNT(*) n FROM workspace_tasks WHERE user_id=? AND done=0').get(uid)?.n??0)>=100)throw new HttpError(409,'ابتدا کارهای باز را تکمیل کنید؛ حداکثر ۱۰۰ کار باز مجاز است.');
   return {ok:true,id:Number(db.prepare('INSERT INTO workspace_tasks(user_id,title,due_date,priority) VALUES(?,?,?,?)').run(uid,title,due,String(priority)).lastInsertRowid)};
  }
  if(input.action==='toggle_task'||input.action==='delete_task'){
   const id=Number(input.id),task=db.prepare('SELECT done,version FROM workspace_tasks WHERE id=? AND user_id=?').get(id,uid);if(!task)throw new HttpError(404,'کار شخصی یافت نشد.');
   if(input.version!==task.version)throw new HttpError(409,'این کار تغییر کرده است؛ صفحه را تازه کنید.');
   if(input.action==='delete_task')db.prepare('DELETE FROM workspace_tasks WHERE id=? AND user_id=?').run(id,uid);else db.prepare('UPDATE workspace_tasks SET done=?,version=version+1 WHERE id=? AND user_id=?').run(task.done?0:1,id,uid);
   return {ok:true};
  }
  throw new HttpError(400,'عملیات کارتابل معتبر نیست.');
 };
 const result=work();db.prepare('INSERT INTO workspace_operations(user_id,operation_key,request_hash,result_json) VALUES(?,?,?,?)').run(uid,operation,hash,JSON.stringify(result));return result;
});}
