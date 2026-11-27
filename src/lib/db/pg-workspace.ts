import {accountRoles} from '../auth-roles';
import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {operationHash,operationKey} from '../operation-identity';
import {MANAGED_STAGES} from '../managed-repair-shared';
import {DEFAULT_WORKSPACE,WORKSPACE_LINKS,workspacePreferences,type WorkspaceModel} from '../workspace-shared';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation,authorizePostgresScope} from './postgres-auth';
import {postgresNotificationVisibility} from './pg-notification-delivery';
import {pgDay,pgId,pgRecord} from './pg-customer-finance';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

const integerFields=new Set(['id','technician_id','technician2_id','manager_id','approver_id','version','done']);
function rowNumbers(row:Record<string,unknown>){return Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value!=null&&integerFields.has(key)?safePostgresInteger(value as string):key==='qty'?Number(value):value]));}

export async function postgresWorkspaceData(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,query:Record<string,string>={}):Promise<WorkspaceModel>{
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,'dashboard.view',branch),uid=scope.session.user.id,q=(name:string)=>postgresRelation(schema,name),can=(permission:string)=>hasPerm(scope.permissions,permission);
  const saved=(await db.query(`SELECT settings,version FROM ${q('workspace_preferences')} WHERE user_id=$1`,[uid])).rows[0];
  let preferences=DEFAULT_WORKSPACE;try{if(saved)preferences=workspacePreferences(JSON.parse(String(saved.settings)));}catch{throw new HttpError(409,'تنظیمات کارتابل نیازمند بازنشانی معتبر است.');}
  const page=Number(query.page??1),search=(query.q??'').trim(),stage=query.stage??'',view=query.view??'actionable';
  if(!Number.isSafeInteger(page)||page<1||page>100000||search.length>100||search.includes('\0')||stage&&!Object.hasOwn(MANAGED_STAGES,stage)||!['actionable','following'].includes(view))throw new HttpError(400,'فیلتر کارتابل معتبر نیست.');
  const from=`FROM ${q('repair_tickets')} t JOIN ${q('repair_statuses')} s ON s.id=t.status_id JOIN ${q('customers')} c ON c.id=t.customer_id JOIN ${q('devices')} d ON d.id=t.device_id LEFT JOIN ${q('managed_repair_cases')} m ON m.ticket_id=t.id`;
  const technician=view==='following'?'(t.technician_id=$2 OR t.technician2_id=$2)':"((t.technician_id=$2 OR t.technician2_id=$2) AND (m.stage IS NULL OR m.stage IN ('diagnosis','repair')))";
  const managerStage=view==='following'?'m.manager_id=$2':`(m.stage IN ('general','manager_review','approved_queue') AND (m.manager_id IS NULL OR m.manager_id=$2 OR NOT EXISTS(SELECT 1 FROM ${q('users')} old WHERE old.id=m.manager_id AND old.is_active=1 AND old.branch_id=t.branch_id)))`;
  const approver=view==='following'?'m.approver_id=$2':"(m.approver_id=$2 AND m.stage='owner_review')";
  const controller=`($3::boolean AND ($4 IN ('owner','admin') OR t.branch_id=$5 AND ($4 IN ('manager','repair_manager') OR EXISTS(SELECT 1 FROM ${q('repair_workflow_supervisors')} supervisor WHERE supervisor.user_id=$2 AND supervisor.branch_id=t.branch_id))))`;
  const where=`($1::bigint IS NULL OR t.branch_id=$1) AND s.category!='closed' AND (${technician} OR ${approver} OR (${controller} AND (${managerStage} OR m.stage IS NULL AND t.technician_id IS NULL)) OR ($6::boolean AND (m.stage='reception' OR m.stage IS NULL AND s.name='Ready for Pickup'))) AND ($7='' OR m.stage=$7) AND ($8='' OR t.number ILIKE '%'||$8||'%' OR c.last_name ILIKE '%'||$8||'%' OR COALESCE(d.model,'') ILIKE '%'||$8||'%')`;
  const values=[scope.branchId,uid,can('repairs.assign'),scope.session.user.role,scope.session.user.branch_id,can('repairs.deliver'),stage,search];
  let repairs:WorkspaceModel['repairs']=[],repairTotal=0;
  if(can('repairs.view')){
   repairTotal=safePostgresInteger((await db.query(`SELECT COUNT(*) n ${from} WHERE ${where}`,values)).rows[0].n);
   const order=preferences.sort==='oldest'?'t.created_at,t.id':preferences.sort==='recent'?'t.id DESC':"CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,CASE WHEN pg_input_is_valid(t.estimated_completion,'timestamp with time zone') THEN CASE WHEN t.estimated_completion::timestamptz<clock_timestamp() THEN 0 ELSE 1 END ELSE 1 END,t.created_at,t.id";
   repairs=(await db.query(`SELECT t.id,t.number,t.priority,t.estimated_completion,t.created_at,t.technician_id,t.technician2_id,m.stage,m.version,m.manager_id,m.approver_id,s.name status,c.first_name,c.last_name,c.salutation,d.model,d.brand,b.name branch_name ${from} JOIN ${q('branches')} b ON b.id=t.branch_id WHERE ${where} ORDER BY ${order} LIMIT 20 OFFSET $9`,[...values,(page-1)*20])).rows.map(rowNumbers) as WorkspaceModel['repairs'];
  }
  const visibility=postgresNotificationVisibility(schema,'$1','$2','n',scope.permissions,scope.session.user.role==='technician'),noticeValues=[uid,scope.branchId];
  const notificationCount=safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM ${q('notifications')} n WHERE ${visibility} AND COALESCE(n.read,0)=0`,noticeValues)).rows[0].n);
  const notifications=(await db.query(`SELECT n.id,n.title,n.body,n.link,n.created_at FROM ${q('notifications')} n WHERE ${visibility} AND COALESCE(n.read,0)=0 ORDER BY n.id DESC LIMIT 15`,noticeValues)).rows.map(rowNumbers) as WorkspaceModel['notifications'];
  const tasks=(await db.query(`SELECT id,title,due_date,priority,done,version FROM ${q('workspace_tasks')} WHERE user_id=$1 ORDER BY done,CASE priority WHEN 'urgent' THEN 0 ELSE 1 END,COALESCE(due_date,'9999-12-31'),id DESC LIMIT 100`,[uid])).rows.map(rowNumbers) as WorkspaceModel['tasks'];
  const taskCount=safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM ${q('workspace_tasks')} WHERE user_id=$1 AND done=0`,[uid])).rows[0].n);
  let invoices:WorkspaceModel['invoices']=[],invoiceCount=0,stock:WorkspaceModel['stock']=[],stockCount=0,purchases:WorkspaceModel['purchases']=[],purchaseCount=0,appointments:WorkspaceModel['appointments']=[],appointmentCount=0;
  if(can('invoices.view')){
   const filter="status NOT IN ('draft','cancelled') AND total>paid AND COALESCE(type,'repair')!='purchase' AND ($1::bigint IS NULL OR branch_id=$1)";
   invoiceCount=safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM ${q('effective_invoices')} WHERE ${filter}`,[scope.branchId])).rows[0].n);
   invoices=(await db.query(`SELECT id,number,due_date,status FROM ${q('effective_invoices')} WHERE ${filter} ORDER BY COALESCE(due_date,'9999-12-31'),id LIMIT 15`,[scope.branchId])).rows.map(rowNumbers) as WorkspaceModel['invoices'];
  }
  if(can('inventory.view')){
   const filter=`FROM ${q('parts')} p LEFT JOIN ${q('inventory_stock')} i ON i.part_id=p.id AND ($1::bigint IS NULL OR i.location_id IN(SELECT id FROM ${q('inventory_locations')} WHERE branch_id=$1)) WHERE p.is_active=1 GROUP BY p.id HAVING COALESCE(SUM(i.qty),0)<=GREATEST(COALESCE(p.reorder_point,0),COALESCE(p.min_stock,0)) AND GREATEST(COALESCE(p.reorder_point,0),COALESCE(p.min_stock,0))>0`;
   stockCount=safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM(SELECT p.id ${filter}) low_stock`,[scope.branchId])).rows[0].n);
   stock=(await db.query(`SELECT p.id,p.name,COALESCE(SUM(i.qty),0) qty ${filter} ORDER BY qty,p.id LIMIT 15`,[scope.branchId])).rows.map(rowNumbers) as WorkspaceModel['stock'];
  }
  if(can('purchasing.view')){
   const filter="status IN ('draft','sent','partially_received') AND ($1::bigint IS NULL OR branch_id=$1)";
   purchaseCount=safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM ${q('purchase_orders')} WHERE ${filter}`,[scope.branchId])).rows[0].n);
   purchases=(await db.query(`SELECT id,number,expected_date,status FROM ${q('purchase_orders')} WHERE ${filter} ORDER BY COALESCE(expected_date,'9999-12-31'),id LIMIT 15`,[scope.branchId])).rows.map(rowNumbers) as WorkspaceModel['purchases'];
  }
  if(can('appointments.view')){
   const filter="status IN ('requested','confirmed') AND ($1::bigint IS NULL OR branch_id=$1)";
   appointmentCount=safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM ${q('appointments')} WHERE ${filter}`,[scope.branchId])).rows[0].n);
   appointments=(await db.query(`SELECT id,preferred_at,status FROM ${q('appointments')} WHERE ${filter} ORDER BY preferred_at,id LIMIT 15`,[scope.branchId])).rows.map(rowNumbers) as WorkspaceModel['appointments'];
  }
  const links=WORKSPACE_LINKS.filter(link=>can(link.perm));
  return {user:{name:scope.session.user.name,role:scope.session.user.role,roles:accountRoles(scope.session.user)},preferences,preferenceVersion:saved?safePostgresInteger(saved.version):0,links,pinned:preferences.pins.flatMap(pin=>links.filter(link=>link.id===pin)),repairs,repairTotal,page,pages:Math.max(1,Math.ceil(repairTotal/20)),tasks,taskCount,notifications,notificationCount,invoices,invoiceCount,stock,stockCount,purchases,purchaseCount,appointments,appointmentCount,access:{repairs:can('repairs.view'),finance:can('invoices.view'),inventory:can('inventory.view')||can('purchasing.view'),appointments:can('appointments.view')}};
 },{isolation:'repeatable read'});
}

export async function writePostgresWorkspace(db:PostgresDatabase,schema:string,token:string|undefined,payload:unknown,key:unknown){
 const input=pgRecord(payload),operation=operationKey(key),hash=operationHash(payload),q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  const scope=await authorizePostgresScope(db,schema,token??'','dashboard.view',null,true),uid=scope.session.user.id;
  // One account-wide lock also protects the 100-open-task limit across processes.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[schema,'workspace:'+uid]);
  // Recheck current employment and personal denies after waiting for the lock.
  await requirePostgresIdentity(db,schema,token,'dashboard.view',null);
  const prior=(await db.query(`SELECT request_hash,result_json FROM ${q('workspace_operations')} WHERE user_id=$1 AND operation_key=$2`,[uid,operation])).rows[0];
  if(prior){if(prior.request_hash!==hash)throw new HttpError(409,'شناسهٔ درخواست برای عملیات دیگری استفاده شده است.');return JSON.parse(String(prior.result_json)) as {ok:boolean;id?:number};}
  await db.query("SELECT set_config('repaid.workspace_actor',$1,true)",[String(uid)]);
  let result:{ok:boolean;id?:number};
  if(input.action==='preferences'){
   let preferences;try{preferences=workspacePreferences(input.preferences);}catch{throw new HttpError(400,'تنظیمات کارتابل معتبر نیست.');}
   const saved=(await db.query(`SELECT version FROM ${q('workspace_preferences')} WHERE user_id=$1 FOR UPDATE`,[uid])).rows[0];
   if(!Number.isSafeInteger(input.version)||input.version!==(saved?safePostgresInteger(saved.version):0))throw new HttpError(409,'تنظیمات در پنجرهٔ دیگری تغییر کرده است؛ تازه کنید.');
   await db.query(`INSERT INTO ${q('workspace_preferences')}(user_id,settings,version) VALUES($1,$2,1) ON CONFLICT(user_id) DO UPDATE SET settings=EXCLUDED.settings,version=${q('workspace_preferences')}.version+1`,[uid,JSON.stringify(preferences)]);result={ok:true};
  }else if(input.action==='create_task'){
   const title=typeof input.title==='string'?input.title.trim():'';if(!title||title.length>200||title.includes('\0'))throw new HttpError(400,'عنوان کار بین ۱ تا ۲۰۰ نویسه باشد.');
   const due=input.due_date==null||input.due_date===''?null:pgDay(input.due_date),priority=input.priority??'normal';if(!['normal','urgent'].includes(String(priority)))throw new HttpError(400,'اولویت کار معتبر نیست.');
   if(safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM ${q('workspace_tasks')} WHERE user_id=$1 AND done=0`,[uid])).rows[0].n)>=100)throw new HttpError(409,'حداکثر ۱۰۰ کار باز مجاز است.');
   const row=(await db.query(`INSERT INTO ${q('workspace_tasks')}(user_id,title,due_date,priority) VALUES($1,$2,$3,$4) RETURNING id`,[uid,title,due,priority])).rows[0];result={ok:true,id:safePostgresInteger(row.id)};
  }else if(input.action==='toggle_task'||input.action==='delete_task'){
   const id=pgId(input.id),task=(await db.query(`SELECT done,version FROM ${q('workspace_tasks')} WHERE id=$1 AND user_id=$2 FOR UPDATE`,[id,uid])).rows[0];if(!task)throw new HttpError(404,'کار شخصی یافت نشد.');
   if(!Number.isSafeInteger(input.version)||input.version!==safePostgresInteger(task.version))throw new HttpError(409,'این کار تغییر کرده است؛ صفحه را تازه کنید.');
   if(input.action==='toggle_task'&&safePostgresInteger(task.done)===1&&safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM ${q('workspace_tasks')} WHERE user_id=$1 AND done=0`,[uid])).rows[0].n)>=100)throw new HttpError(409,'حداکثر ۱۰۰ کار باز مجاز است.');
   if(input.action==='delete_task')await db.query(`DELETE FROM ${q('workspace_tasks')} WHERE id=$1 AND user_id=$2`,[id,uid]);
   else await db.query(`UPDATE ${q('workspace_tasks')} SET done=CASE WHEN done=0 THEN 1 ELSE 0 END,version=version+1 WHERE id=$1 AND user_id=$2`,[id,uid]);result={ok:true};
  }else throw new HttpError(400,'عملیات کارتابل معتبر نیست.');
  await db.query(`INSERT INTO ${q('workspace_operations')}(user_id,operation_key,request_hash,result_json) VALUES($1,$2,$3,$4)`,[uid,operation,hash,JSON.stringify(result)]);return result;
 });
}
