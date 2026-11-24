import type {FinancialTrial} from './pg-financial-setup';
import {createHash,randomBytes} from 'node:crypto';
import {HttpError} from '../http-error';
import {operationHash} from '../operation-identity';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {pgId,pgRecord,pgText} from './pg-customer-finance';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {createLinuxPostgresRecovery,checkLinuxPostgresRecovery,scrubLinuxPostgresRepository,rehearseLinuxPostgresRecovery} from './postgres-linux-recovery';

export type RecoveryAction='create'|'check'|'scrub'|'rehearse';
const actions:RecoveryAction[]=['create','check','scrub','rehearse'];
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const now=()=>new Date().toISOString();
const senior=(role:string)=>{if(!['owner','admin'].includes(role))throw new HttpError(403,'کنترل پشتیبان فقط در دسترس مدیر ارشد است.');};
const fields='id,action,state,requested_by,requester_name,created_at,execution_id,started_at,heartbeat_at,finished_at,result_json,operator_reference';

/** Web requests enqueue durable work only. Repository passwords and recovery
 * administration credentials belong to the separate Linux worker process. */
export class PostgresRecoveryJobs{
 constructor(private db:PostgresDatabase,private schema:string){}
 async list(token:string|undefined,before=0){
  if(!Number.isSafeInteger(before)||before<0)throw new HttpError(400,'صفحهٔ سوابق معتبر نیست.');
  return this.db.transaction(async()=>{
   const actor=await requirePostgresIdentity(this.db,this.schema,token,'settings.edit');senior(actor.session.user.role);
   const rows=(await this.db.query(`SELECT ${fields} FROM ${postgresRelation(this.schema,'pg_recovery_jobs')} WHERE ($1::bigint=0 OR id<$1) ORDER BY id DESC LIMIT 21`,[before])).rows;
   const active=(await this.db.query(`SELECT id,state,action FROM ${postgresRelation(this.schema,'pg_recovery_jobs')} WHERE state IN ('queued','running','needs_review') LIMIT 1`)).rows[0];
   return {jobs:rows.slice(0,20).map(row=>({id:safePostgresInteger(row.id),action:String(row.action),state:String(row.state),requested_by:safePostgresInteger(row.requested_by),requester_name:String(row.requester_name),created_at:String(row.created_at),execution_id:row.execution_id==null?null:String(row.execution_id),started_at:row.started_at==null?null:String(row.started_at),heartbeat_at:row.heartbeat_at==null?null:String(row.heartbeat_at),finished_at:row.finished_at==null?null:String(row.finished_at),operator_reference:row.operator_reference==null?null:String(row.operator_reference),result:row.result_json==null?null:pgRecord(JSON.parse(String(row.result_json)))})),active_job:active?{id:safePostgresInteger(active.id),state:String(active.state),action:String(active.action)}:null,hasMore:rows.length>20,automatic_retry:false,production_activated:false};
  },{isolation:'repeatable read',readOnly:true});
 }
 async request(token:string|undefined,input:unknown,key:unknown){
  const body=pgRecord(input);if(Object.keys(body).some(key=>key!=='action')||!actions.includes(body.action as RecoveryAction))throw new HttpError(400,'عملیات پشتیبان معتبر نیست.');
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'settings.edit');senior(actor.session.user.role);
  const q=(name:string)=>postgresRelation(this.schema,name),branch=(await this.db.query(`SELECT id FROM ${q('branches')} WHERE is_active=1 ORDER BY id LIMIT 1`)).rows[0];if(!branch)throw new HttpError(409,'یک شعبهٔ فعال برای ثبت درخواست لازم است.');
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:'settings.edit',branchId:safePostgresInteger(branch.id),operation:'backup.recovery',scope:'business',key,payload:body,authorizeReplay:async current=>senior(current.session.user.role)},async scope=>{
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),19204338)',[this.schema]);
   const pending=(await this.db.query(`SELECT id,state FROM ${q('pg_recovery_jobs')} WHERE state IN ('queued','running','needs_review') LIMIT 1`)).rows[0];
   if(pending)throw new HttpError(409,pending.state==='needs_review'?'نتیجهٔ اجرای قبلی نامطمئن است؛ بررسی اپراتور لینوکس لازم است.':'درخواست پشتیبان قبلی هنوز در صف یا در حال اجراست.');
   await this.db.query(`SELECT set_config('repaid.recovery_actor',$1,true)`,[String(scope.session.user.id)]);
   const row=(await this.db.query(`INSERT INTO ${q('pg_recovery_jobs')}(action,state,requested_by,requester_name,branch_id,operation_key,request_hash,created_at) VALUES($1,'queued',$2,$3,$4,$5,$6,$7) RETURNING id`,[body.action,scope.session.user.id,scope.session.user.name,scope.branchId,String(key),operationHash(body),now()])).rows[0];
   return {job_id:safePostgresInteger(row.id),state:'queued',production_activated:false};
  });
 }
}

function recoveryEvidence(action:RecoveryAction,value:unknown){
 const result=pgRecord(value);if(result.production_activated!==false)throw Error('Recovery executor must never activate production');
 const required=action==='create'?['archived','archive_bytes_verified']:action==='check'?['fresh']:action==='scrub'?['repository_data_verified']:['restored','ledger_verified','source_preserved','planner_statistics_initialized'];
 if(required.some(key=>result[key]!==true))throw Error('Recovery executor returned incomplete action evidence');
 if(result.financial_trial===true){for(const key of ['document_hash','source_hash','dump_sha256'])if(typeof result[key]!=='string'||!/^[a-f0-9]{64}$/.test(String(result[key])))throw Error('Financial restore trial hash required');if(!['opening','correction'].includes(String(result.subject_kind))||!Number.isSafeInteger(result.subject_id)||Number(result.subject_id)<=0)throw Error('Financial restore subject identity required');}
 if(action!=='scrub'&&(typeof result.snapshot!=='string'||!/^[a-f0-9]{64}$/.test(result.snapshot)))throw Error('Recovery executor snapshot evidence missing');
 const publicResult:Record<string,string|number|boolean>={production_activated:false};
 for(const key of ['financial_trial','subject_kind','document_hash','source_hash','dump_sha256','snapshot','archived','archive_bytes_verified','database_restore_verified','objects_restore_verified','physical_offhost_verified','fresh','repository_data_verified','restored','ledger_verified','source_preserved','planner_statistics_initialized','application_wide_ready','sms_gateway_disabled'])if(result[key]!=null){const value=result[key];if(typeof value!=='string'&&typeof value!=='boolean')throw Error('Invalid recovery evidence');publicResult[key]=value;}
 for(const key of ['subject_id','tables','objects','source_schema_version','restored_schema_version','sessions_invalidated','downloads_invalidated','preparations_abandoned','signature_requests_expired','tracking_tokens_invalidated','sms_reconciliation_required'])if(result[key]!=null){if(!Number.isSafeInteger(result[key])||Number(result[key])<0)throw Error('Invalid recovery evidence count');publicResult[key]=Number(result[key]);}
 return publicResult;
}
export async function executeLinuxRecoveryJob(action:RecoveryAction,financialTrial?:FinancialTrial){
 if(financialTrial){if(action!=='rehearse')throw Error('Financial trial requires a restore action');const point=await createLinuxPostgresRecovery();return rehearseLinuxPostgresRecovery(point.snapshot,financialTrial);}
 return action==='create'?createLinuxPostgresRecovery():action==='check'?checkLinuxPostgresRecovery():action==='scrub'?scrubLinuxPostgresRepository():rehearseLinuxPostgresRecovery();
}
/** A claimed job is never automatically reclaimed, retried or assumed failed.
 * Losing this process can leave a successful external archive with no receipt. */
export async function runNextPostgresRecoveryJob(db:PostgresDatabase,schema:string,execute:(action:RecoveryAction,financialTrial?:FinancialTrial)=>Promise<unknown>=executeLinuxRecoveryJob){
 const q=(name:string)=>postgresRelation(schema,name),lease=randomBytes(32).toString('hex'),execution=randomBytes(24).toString('hex');
 const claim=await db.transaction(async()=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1),19204338)',[schema]);
  const row=(await db.query(`SELECT j.*,u.role,u.is_active,EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=j.requested_by AND p.effect='deny' AND p.perm IN ('settings.edit','settings.*','*')) denied FROM ${q('pg_recovery_jobs')} j JOIN ${q('users')} u ON u.id=j.requested_by WHERE j.state='queued' ORDER BY j.id LIMIT 1 FOR UPDATE OF j`)).rows[0];
  if(!row)return null;
  if(!['owner','admin'].includes(String(row.role))||Number(row.is_active)!==1||row.denied===true){await db.query(`UPDATE ${q('pg_recovery_jobs')} SET state='cancelled',finished_at=$1,result_json=$2 WHERE id=$3`,[now(),JSON.stringify({code:'REQUEST_AUTHORITY_REVOKED'}),row.id]);return {cancelled:true as const,id:safePostgresInteger(row.id)};}
  await db.query(`UPDATE ${q('pg_recovery_jobs')} SET state='running',lease_hash=$1,execution_id=$2,started_at=$3,heartbeat_at=$3 WHERE id=$4`,[digest(lease),execution,now(),row.id]);
  return {cancelled:false as const,id:safePostgresInteger(row.id),action:row.action as RecoveryAction};
 });
 if(!claim||claim.cancelled)return {worked:claim!==null,...(claim?{job_id:claim.id,state:'cancelled'}:{})};
 let heartbeat=Promise.resolve(),heartbeatReported=false;
 const update=async(state:'running'|'completed'|'needs_review',result?:Record<string,unknown>)=>db.transaction(async()=>{
  await db.query(`SELECT set_config('repaid.recovery_lease',$1,true)`,[lease]);
  const changed=await db.query(`UPDATE ${q('pg_recovery_jobs')} SET state=$1,heartbeat_at=$2,finished_at=CASE WHEN $1='running' THEN NULL ELSE $2 END,result_json=$3 WHERE id=$4 AND state='running' AND lease_hash=$5`,[state,now(),result==null?null:JSON.stringify(result),claim.id,digest(lease)]);
  if(changed.rowCount!==1)throw Error('Recovery job lease or final state changed; operator review required');
 });
 // Heartbeats are diagnostic only. They never cause reclamation or repetition
 // of external work. A verified result still needs its exclusive final commit.
 const timer=setInterval(()=>{heartbeat=heartbeat.then(async()=>{try{await update('running');}catch{if(!heartbeatReported){heartbeatReported=true;console.error(JSON.stringify({event:'postgres_recovery_heartbeat_failed',job_id:claim.id}));}}});},20000);
 let result:Record<string,string|number|boolean>|undefined,failure:unknown;
 try{
  const binding=(await db.query(`SELECT subject_kind,subject_id,requested_by,document_hash,source_hash FROM ${q('pg_financial_rehearsals')} WHERE job_id=$1`,[claim.id])).rows[0];
  const financialTrial:FinancialTrial|undefined=binding?{subject_kind:binding.subject_kind as FinancialTrial['subject_kind'],subject_id:safePostgresInteger(binding.subject_id),requested_by:safePostgresInteger(binding.requested_by),document_hash:String(binding.document_hash),source_hash:String(binding.source_hash)}:undefined;
  result=recoveryEvidence(claim.action,await execute(claim.action,financialTrial));
  if(financialTrial&&(result.financial_trial!==true||result.subject_kind!==financialTrial.subject_kind||result.subject_id!==financialTrial.subject_id||result.document_hash!==financialTrial.document_hash||result.source_hash!==financialTrial.source_hash))throw Error('Financial trial outcome differs from its immutable queued subject');
 }catch(error){failure=error;}finally{clearInterval(timer);await heartbeat;}
 if(failure||!result){await update('needs_review',{code:'RECOVERY_EXECUTION_UNCERTAIN',production_activated:false});throw new Error('Recovery execution requires operator review; no automatic retry',{cause:failure});}
 await update('completed',result);return {worked:true,job_id:claim.id,state:'completed',result};
}

/** Local CLI only, after the operator has verified the worker stopped and any
 * recovery lock was reviewed. This records uncertainty; it never invents success. */
export async function reviewInterruptedPostgresRecoveryJob(db:PostgresDatabase,schema:string,id:number,reference:unknown){
 const reason=pgText(reference,1000,true);if(reason===null)throw new HttpError(400,'مرجع بررسی اپراتور لازم است.');
 return db.transaction(async()=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1),19204338)',[schema]);await db.query(`SELECT set_config('repaid.recovery_operator','confirmed-stopped',true)`);
  const changed=await db.query(`UPDATE ${postgresRelation(schema,'pg_recovery_jobs')} SET state='reviewed',operator_reference=$1,finished_at=$2 WHERE id=$3 AND state IN ('running','needs_review')`,[reason,now(),pgId(id)]);
  if(changed.rowCount!==1)throw new HttpError(409,'درخواست نامطمئن برای بررسی یافت نشد.');return {job_id:id,state:'reviewed',recovery_verified:false,production_activated:false};
 });
}
