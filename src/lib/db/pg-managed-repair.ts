import {postgresMultiRolePermissionSql} from './pg-multi-role-guards';
import {postgresRepairReadAccess} from './pg-repair-read';
import {createHash} from 'node:crypto';
import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import type {ManagedStage} from '../managed-repair-shared';
import {postgresRelation,postgresEffectivePermissions,type Scope} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {postgresRepairAccess} from './pg-repair-workflow';
import {assignPostgresRepairs} from './pg-repair-assignment';
import {pgId,pgRecord,pgText,pgMoney} from './pg-customer-finance';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresManagedController,postgresManagedFingerprint,postgresManagedFingerprintMatches,assertPostgresManagedQuote} from './pg-managed-repair-policy';
import {movePostgresStock} from './postgres-inventory';
import {PostgresSms} from './pg-sms';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {managedPermitSql,POSTGRES_MANAGED_STAGE_LABELS_V1} from './pg-managed-repair-guards';

const integer=(value:unknown)=>safePostgresInteger(value as string|number|bigint);
export async function postgresCurrentQcApproved(db:PostgresDatabase,schema:string,ticket:Record<string,unknown>){
 if(ticket.status_name!=='Quality Control')return false;
 return (await db.query(`SELECT ${postgresRelation(schema,'managed_qc_approved')}($1,$2) approved`,[ticket.id,ticket.status_id])).rows[0].approved===true;
}
export class PostgresManagedRepair{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(table:string)=>postgresRelation(this.schema,table);
 async read(token:string|undefined,branch:number|null,id:number){const q=this.q;return this.db.transaction(async()=>{
  const access=await postgresRepairAccess(this.db,this.schema,token,branch,pgId(id)),scope=access.scope,ticket=access.ticket,raw=(await this.db.query(`SELECT * FROM ${q('managed_repair_cases')} WHERE ticket_id=$1`,[id])).rows[0],controller=await postgresManagedController(this.db,this.schema,scope,pgId(ticket.branch_id));
  const workers=controller?(await this.db.query(`SELECT id,name FROM ${q('users')} WHERE is_active=1 AND branch_id=$1 AND (role IN ('technician','repair_manager') OR additional_roles && ARRAY['technician','repair_manager']::text[]) ORDER BY name,id LIMIT 501`,[ticket.branch_id])).rows:[],reviewers=controller?(await this.db.query(`SELECT id,name,role FROM ${q('users')} candidate WHERE is_active=1 AND (branch_id=$1 OR role IN ('owner','admin')) AND id IS DISTINCT FROM $2::bigint AND id IS DISTINCT FROM $3::bigint AND ${postgresMultiRolePermissionSql(managedPermitSql(this.schema,'candidate.id','approvals.repair_estimate'))} AND ${postgresMultiRolePermissionSql(managedPermitSql(this.schema,'candidate.id','repairs.view'))} ORDER BY name,id LIMIT 501`,[ticket.branch_id,ticket.technician_id,ticket.technician2_id])).rows:[];
  const hidePrices=(await postgresRepairReadAccess(this.db,this.schema,token,branch)).hidePrices;const estimate=raw?.estimate_id?(await this.db.query(`SELECT id,number,status,total,public_token FROM ${q('estimates')} WHERE id=$1`,[raw.estimate_id])).rows[0]:null;let approval_url:string|null=null,approval_issue:string|null=null;
  if(!hidePrices&&raw?.stage==='customer_approval'&&estimate&&(controller||String(raw.approver_id)===String(scope.session.user.id))){try{await assertPostgresManagedQuote(this.db,this.schema,id);const base=(await this.db.query(`SELECT value FROM ${q('settings')} WHERE key='public_base_url'`)).rows[0]?.value||process.env.APP_ORIGIN;if(typeof base!=='string'||!base)throw new HttpError(503,'نشانی عمومی پنل تنظیم نشده است.');const link=new URL('/track/estimate/'+estimate.public_token,base);if(!['http:','https:'].includes(link.protocol)||link.username||link.password)throw new HttpError(503,'نشانی عمومی پنل معتبر نیست.');approval_url=link.toString();}catch(error){if(!(error instanceof HttpError)||error.status!==409)throw error;approval_issue=error.message;}}
  const history=(await this.db.query(`SELECT e.id,e.actor_id,COALESCE(e.actor_name,u.name) actor_name,e.actor_role,e.recipient_id,e.recipient_name,e.recipient_role,e.action,e.from_stage,e.to_stage,e.note,e.created_at FROM ${q('managed_repair_events')} e LEFT JOIN ${q('users')} u ON u.id=e.actor_id WHERE e.ticket_id=$1 ORDER BY e.id DESC LIMIT 51`,[id])).rows;
  return {qcApproved:raw?.stage==='repair'&&await postgresCurrentQcApproved(this.db,this.schema,ticket),closed:ticket.status_category==='closed'||ticket.delivered_at!=null,state:raw?{stage:String(raw.stage),version:integer(raw.version),internal_approved_at:raw.internal_approved_at==null?null:String(raw.internal_approved_at)}:null,mode:access.policy.mode,controller,technician:!access.pendingAcceptance&&[ticket.technician_id,ticket.technician2_id].includes(String(scope.session.user.id)),approver:raw!=null&&String(raw.approver_id)===String(scope.session.user.id)&&hasPerm(await postgresEffectivePermissions(this.db,this.schema,scope.session.user.id,scope.session.user.role),'approvals.repair_estimate'),technicians:workers.slice(0,500).map(row=>({id:pgId(row.id),name:String(row.name)})),approvers:reviewers.slice(0,500).map(row=>({id:pgId(row.id),name:String(row.name),role:String(row.role)})),hasMoreTechnicians:workers.length>500,hasMoreApprovers:reviewers.length>500,estimate:estimate?{id:pgId(estimate.id),number:String(estimate.number),status:String(estimate.status),total:hidePrices?null:pgMoney(estimate.total)}:null,approval_url,approval_issue,history:history.slice(0,50).map(row=>({...row,id:pgId(row.id),actor_id:row.actor_id==null?null:pgId(row.actor_id),recipient_id:row.recipient_id==null?null:pgId(row.recipient_id)})),hasMoreHistory:history.length>50,open_timers:integer((await this.db.query(`SELECT count(*) n FROM ${q('time_entries')} WHERE ticket_id=$1 AND ended_at IS NULL`,[id])).rows[0].n)};
 },{isolation:'repeatable read',readOnly:true});}
 private async pause(id:number,version:number,confirmed:unknown,now:string){
  const timers=(await this.db.query(`SELECT id,started_at FROM ${this.q('time_entries')} WHERE ticket_id=$1 AND ended_at IS NULL ORDER BY id LIMIT 1001 FOR UPDATE`,[id])).rows;
  if(timers.length>1000||timers.length&&confirmed!==true)throw new HttpError(409,'توقف زمان‌سنج‌های باز و تحویل کار را صریحاً تأیید کنید.');
  for(const row of timers){const raw=String(row.started_at),started=Date.parse(/[zZ]|[+-]\d\d(?::?\d\d)?$/.test(raw)?raw:raw.replace(' ','T')+'Z');if(!Number.isFinite(started)||started>Date.parse(now))throw new HttpError(409,'زمان‌سنج نامعتبر نیازمند بررسی است.');}
  await this.db.query(`UPDATE ${this.q('time_entries')} timer SET ended_at=to_char(least($2::timestamptz,(SELECT deadline FROM ${this.q('repair_timer_activity')} WHERE entry_id=timer.id)) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),minutes_active=greatest(1,round(extract(epoch FROM (least($2::timestamptz,(SELECT deadline FROM ${this.q('repair_timer_activity')} WHERE entry_id=timer.id))-started_at::timestamptz))/60))::bigint,managed_closed_version=$3 WHERE ticket_id=$1 AND ended_at IS NULL`,[id,now,version]);
 }
 private async activate(id:number,version:number,scope:Scope){
  await assertPostgresManagedQuote(this.db,this.schema,id,true);const rows=(await this.db.query(`SELECT * FROM ${this.q('ticket_items')} WHERE ticket_id=$1 AND consumed=0 ORDER BY id LIMIT 1001 FOR UPDATE`,[id])).rows;if(rows.length>1000)throw new HttpError(409,'تعداد اقلام نیازمند بررسی مستقل است.');
  for(const row of rows){let cost=pgMoney(row.cost??0);if(row.kind==='part'){const part=(await this.db.query(`SELECT avg_cost,purchase_price FROM ${this.q('parts')} WHERE id=$1 AND is_active=1 FOR SHARE`,[row.ref_id])).rows[0];if(!part)throw new HttpError(409,'قطعهٔ مصوب در کاتالوگ فعال موجود نیست.');cost=pgMoney(part.avg_cost??part.purchase_price??0);await movePostgresStock(this.db,this.schema,{part_id:pgId(row.ref_id),qty:-Number(row.qty),type:'repair_consumption',ref_type:'ticket_item',ref_id:pgId(row.id),unit_cost:cost,user_id:scope.session.user.id,branch_id:scope.branchId??undefined,note:'مصرف اقلام پس از تأیید برآورد'},scope);}
   await this.db.query(`UPDATE ${this.q('ticket_items')} SET consumed=1,cost=$2,managed_consumed_version=$3 WHERE id=$1`,[row.id,cost,version]);
  }
 }
 async action(token:string|undefined,branch:number|null,id:number,payload:unknown,key:string|null){
  const b=pgRecord(payload),action=String(b.action),note=pgText(b.note,2000)??'',q=this.q,initial=await postgresRepairAccess(this.db,this.schema,token,branch,pgId(id)),target=pgId(initial.ticket.branch_id);
  if(!['adopt','assign','submit_estimate','forward','approve_cost','return_diagnosis','recall','reject_cost','request_revision','finish_repair'].includes(action)||b.pause_timers!=null&&typeof b.pause_timers!=='boolean')throw new HttpError(400,'عملیات تحویل پرونده معتبر نیست.');
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:'repairs.view',branchId:target,operation:'repair.handoff',key,payload:{ticket_id:id,...b},authorizeReplay:async()=>{await postgresRepairAccess(this.db,this.schema,token,target,id);}},async scope=>{
   const access=await postgresRepairAccess(this.db,this.schema,token,target,id,{mutation:true,lock:true,scope,allowUnaccepted:!['submit_estimate','request_revision','finish_repair'].includes(action)}),ticket=access.ticket,state=(await this.db.query(`SELECT * FROM ${q('managed_repair_cases')} WHERE ticket_id=$1 FOR UPDATE`,[id])).rows[0],manager=await postgresManagedController(this.db,this.schema,scope,target),tech=[ticket.technician_id,ticket.technician2_id].includes(String(scope.session.user.id));
   if(ticket.status_category==='closed'||ticket.delivered_at)throw new HttpError(409,'پرونده بسته است.');if(action!=='adopt'&&(!state||!Number.isSafeInteger(b.version)||integer(state.version)!==b.version))throw new HttpError(409,'مرحلهٔ پرونده تغییر کرده است؛ اطلاعات تازه را ببینید.');
   if(action==='assign'){
    if(!manager||!['general','approved_queue','diagnosis','repair'].includes(String(state.stage)))throw new HttpError(403,'مجوز ارجاع در این مرحله وجود ندارد.');
    if(['approved_queue','repair'].includes(String(state.stage)))await assertPostgresManagedQuote(this.db,this.schema,id,true);
    const worker=pgId(b.technician_id);if(String(state.internal_approved_by)===String(worker))throw new HttpError(409,'تعمیرکار و تأییدکنندهٔ مستقل هزینه باید متفاوت باشند.');
    const result=await assignPostgresRepairs(this.db,this.schema,token,target,{technician_id:worker,ticket_id:id,expect:ticket.technician_id==null?null:pgId(ticket.technician_id),version:integer(ticket.assignment_version),workflow_revision:access.policy.revision,reason:note||'ارجاع مرحلهٔ جدید پس از بررسی مدیریتی',pause_timers:b.pause_timers===true},'handoff_assign_'+createHash('sha256').update(String(key)).digest('hex'));
    const failed=result.results.find(row=>!row.ok);if(failed)throw new HttpError(409,'reason' in failed?String(failed.reason):'ارجاع انجام نشد.');
    const current=(await this.db.query(`SELECT stage,version FROM ${q('managed_repair_cases')} WHERE ticket_id=$1`,[id])).rows[0];return {ok:true,ticket_id:id,case_version:integer(current.version),stage:String(current.stage)};
   }
   const version=state?integer(state.version)+1:0,now=String((await this.db.query(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') now`)).rows[0].now),patch:Record<string,unknown>={};let next:ManagedStage,status:string|undefined;
   await this.db.query(`SELECT set_config('repaid.managed_actor',$1,true),set_config('repaid.managed_action',$2,true),set_config('repaid.managed_ticket',$3,true),set_config('repaid.managed_version',$4,true),set_config('repaid.managed_pause',$5,true)`,[String(scope.session.user.id),action,String(id),String(version),b.pause_timers===true?'1':'0']);
   if(action==='adopt'){
    if(!manager||state||access.policy.mode!=='managed'||note.length<5)throw new HttpError(409,'ورود کنترل‌شده فقط با دلیل و مجوز مدیر در مسیر مدیریتی فعال مجاز است.');await this.pause(id,version,b.pause_timers,now);next='general';
   }else if(action==='submit_estimate'){
    if(!tech||state.stage!=='diagnosis'||!ticket.estimate_id||String(ticket.diagnosis??'').trim().length<3)throw new HttpError(409,'عیب‌یابی و برآورد پیش‌نویس باید توسط تعمیرکار مسئول تکمیل شود.');
    const estimate=(await this.db.query(`SELECT status FROM ${q('estimates')} WHERE id=$1 FOR SHARE`,[ticket.estimate_id])).rows[0];if(estimate?.status!=='draft')throw new HttpError(409,'نسخهٔ پیش‌نویس تازه لازم است.');await postgresManagedFingerprint(this.db,this.schema,id,pgId(ticket.estimate_id));await this.pause(id,version,b.pause_timers,now);patch.estimate_id=ticket.estimate_id;next='manager_review';status='Estimate Prepared';
   }else if(action==='forward'){
    if(!manager||state.stage!=='manager_review'||!state.estimate_id)throw new HttpError(403,'ابتدا مدیر تعمیرات باید برآورد را بررسی کند.');
    const approver=pgId(b.approver_id),user=(await this.db.query(`SELECT id,role,branch_id FROM ${q('users')} WHERE id=$1 AND is_active=1 FOR SHARE NOWAIT`,[approver])).rows[0];if(!user||![ticket.technician_id,ticket.technician2_id].every(value=>String(value)!==String(approver))||!['owner','admin'].includes(String(user.role))&&String(user.branch_id)!==String(target))throw new HttpError(400,'مسئول مستقل و مجاز تأیید هزینه را انتخاب کنید.');
    const permissions=await postgresEffectivePermissions(this.db,this.schema,approver,String(user.role));if(!hasPerm(permissions,'approvals.repair_estimate')||!hasPerm(permissions,'repairs.view'))throw new HttpError(403,'مجوز تأییدکننده معتبر نیست.');
    if((await this.db.query(`SELECT status FROM ${q('estimates')} WHERE id=$1`,[state.estimate_id])).rows[0]?.status!=='draft')throw new HttpError(409,'پیش‌نویس تازه برای بررسی لازم است.');
    Object.assign(patch,{manager_id:scope.session.user.id,approver_id:approver,estimate_hash:await postgresManagedFingerprint(this.db,this.schema,id,pgId(state.estimate_id)),internal_approved_by:null,internal_approved_at:null});next='owner_review';
   }else if(action==='approve_cost'){
    await requirePostgresIdentity(this.db,this.schema,token,'approvals.repair_estimate',target);if(state.stage!=='owner_review'||String(state.approver_id)!==String(scope.session.user.id)||tech||!state.estimate_id||!await postgresManagedFingerprintMatches(this.db,this.schema,id,pgId(state.estimate_id),state.estimate_hash))throw new HttpError(409,'تأیید مستقل به این نسخهٔ معتبر و حساب شما نیاز دارد.');
    const estimate=(await this.db.query(`SELECT status,valid_until FROM ${q('estimates')} WHERE id=$1 FOR UPDATE`,[state.estimate_id])).rows[0];if(!estimate||estimate.status!=='draft'||estimate.valid_until&&String(estimate.valid_until).slice(0,10)<now.slice(0,10))throw new HttpError(409,'برآورد منقضی یا تغییر کرده است؛ پیش‌نویس تازه لازم است.');Object.assign(patch,{internal_approved_by:scope.session.user.id,internal_approved_at:now});next='customer_approval';status='Waiting for Customer Approval';
   }else if(action==='return_diagnosis'){
    if(!manager||!['manager_review','approved_queue'].includes(String(state.stage))||note.length<5)throw new HttpError(403,'بازگشت برای اصلاح به تصمیم مستند مدیر نیاز دارد.');Object.assign(patch,{estimate_id:null,estimate_hash:null,internal_approved_by:null,internal_approved_at:null,approver_id:null});next='diagnosis';status='Diagnosing';
   }else if(action==='recall'){
    if(!manager||!['owner_review','customer_approval'].includes(String(state.stage))||note.length<5)throw new HttpError(403,'بازپس‌گیری بررسی به تصمیم مستند مدیر نیاز دارد.');next='manager_review';
   }else if(action==='reject_cost'){
    await requirePostgresIdentity(this.db,this.schema,token,'approvals.repair_estimate',target);if(state.stage!=='owner_review'||String(state.approver_id)!==String(scope.session.user.id)||note.length<5)throw new HttpError(403,'رد هزینه به مسئول تأیید و دلیل مستند نیاز دارد.');next='manager_review';
   }else if(action==='request_revision'){
    if(!tech||state.stage!=='repair'||note.length<5)throw new HttpError(403,'بازبینی هزینه به شرح تعمیرکار مسئول نیاز دارد.');await this.pause(id,version,b.pause_timers,now);next='manager_review';
   }else{
    if(!tech||state.stage!=='repair'||note.length<5||!['In Repair','Quality Control'].includes(String(ticket.status_name)))throw new HttpError(409,'اتمام کار به تعمیرکار مسئول، شرح و وضعیت تعمیر معتبر نیاز دارد.');
    if(!await postgresCurrentQcApproved(this.db,this.schema,ticket))throw new HttpError(409,'ابتدا دستگاه را به کنترل کیفیت بفرستید و تأیید همین مرحله را ثبت کنید.');
    await this.activate(id,version,scope);await this.pause(id,version,b.pause_timers,now);next='reception';status='Ready for Pickup';
   }
   const metadata={...patch,stage:next,version,updated_at:now,updated_by:scope.session.user.id,last_action:action,last_note:note||null,source_work_version:ticket.work_version,source_status_id:ticket.status_id,receipt_operation:'repair.handoff'},keys=Object.keys(metadata),values=Object.values(metadata);
   if(state)await this.db.query(`UPDATE ${q('managed_repair_cases')} SET ${keys.map((key,index)=>'"'+key+'"=$'+(index+2)).join(',')},native_transaction_id=pg_current_xact_id() WHERE ticket_id=$1`,[id,...values]);
   else{const columns=keys.filter(key=>key!=='native_transaction_id'),args=columns.map(key=>metadata[key as keyof typeof metadata]);await this.db.query(`INSERT INTO ${q('managed_repair_cases')}(ticket_id,${columns.map(key=>'"'+key+'"').join(',')},native_transaction_id) VALUES($1,${args.map((_,index)=>'$'+(index+2)).join(',')},pg_current_xact_id())`,[id,...args]);}
   if(action==='approve_cost')await this.db.query(`UPDATE ${q('estimates')} SET status='sent' WHERE id=$1 AND status='draft'`,[state.estimate_id]);
   const targetStatus=status?(await this.db.query(`SELECT id,notify_customer FROM ${q('repair_statuses')} WHERE name=$1`,[status])).rows[0]:null;if(status&&!targetStatus)throw new HttpError(409,'وضعیت مرحلهٔ بعد در گردش کار تنظیم نشده است.');
   await this.db.query(`UPDATE ${q('repair_tickets')} SET status_id=$2,work_version=work_version+1,updated_at=$3,ready_at=CASE WHEN $4='Ready for Pickup' THEN $3 ELSE ready_at END WHERE id=$1`,[id,targetStatus?.id??ticket.status_id,now,status??null]);
   if(targetStatus&&status&&String(targetStatus.id)!==String(ticket.status_id)){await this.db.query(`INSERT INTO ${q('repair_status_history')}(ticket_id,from_status,to_status,user_id,note,created_at,managed_case_version) VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,ticket.status_id,targetStatus.id,scope.session.user.id,note||POSTGRES_MANAGED_STAGE_LABELS_V1[next],now,version]);await new PostgresSms(this.db,this.schema).enqueueStatus(id,{name:status,notify_customer:Number(targetStatus.notify_customer)},scope.session.user.id,status,'managed:'+id+':'+version);}
   return {ok:true,ticket_id:id,case_version:version,stage:next};
  });
 }
}
