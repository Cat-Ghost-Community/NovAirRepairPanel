import {HttpError} from '../http-error';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {assertPostgresRuntimeActivation,verifyPostgresRuntimeRole} from './pg-runtime-activation';

type Environment=Readonly<Record<string,string|undefined>>;
function runtimeConfigured(environment:Environment){
 if(environment.NODE_ENV!=='production')return true;
 if(!/^[a-f0-9]{64}$/i.test(environment.REPAID_ENCRYPTION_KEY??'')||!environment.APP_ORIGIN)return false;
 try{
  const origin=new URL(environment.APP_ORIGIN);
  return origin.origin===environment.APP_ORIGIN&&(origin.protocol==='https:'&&environment.REPAID_COOKIE_SECURE!=='0'||origin.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(origin.hostname)&&environment.REPAID_COOKIE_SECURE==='0');
 }catch{return false;}
}

/** Lightweight liveness is separate from encrypted disaster-recovery proof. */
export async function postgresReadiness(db:PostgresDatabase,schema:string,environment:Environment=process.env){
 if(schema==='repaid'){await assertPostgresRuntimeActivation(db,schema);await verifyPostgresRuntimeRole(db,schema);}
 const q=(name:string)=>postgresRelation(schema,name);
 const row=(await db.query(`SELECT NOT pg_is_in_recovery() AND current_setting('default_transaction_read_only')='off' AND has_table_privilege(current_user,$1,'INSERT') AND has_table_privilege(current_user,$2,'INSERT') AND has_table_privilege(current_user,$3,'UPDATE') AND has_table_privilege(current_user,$4,'INSERT') AND has_table_privilege(current_user,$4,'DELETE') AND EXISTS(SELECT 1 FROM ${q('branches')} WHERE is_active=1) AND EXISTS(SELECT 1 FROM ${q('users')} u WHERE role='owner' AND is_active=1 AND (branch_id IS NULL OR EXISTS(SELECT 1 FROM ${q('branches')} b WHERE b.id=u.branch_id AND b.is_active=1))) writable_owner`,[q('operation_receipts'),q('audit_logs'),q('repair_tickets'),q('sessions')])).rows[0];
 return {ready:row.writable_owner===true&&runtimeConfigured(environment)};
}

/** Admin-only, read-only bounded statistics. Estimates are labelled and raw
 * activity SQL, credentials, database paths and other users' identity omitted. */
export async function postgresDatabaseHealth(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null){
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,'settings.edit',branch);
  if(!['owner','admin'].includes(scope.session.user.role))throw new HttpError(403,'پایش زیرساخت پایگاه داده فقط برای مدیر سامانه مجاز است.');
  const settings=(await db.query(`SELECT current_setting('server_version_num')::integer version,current_setting('max_connections')::integer max_connections,current_setting('autovacuum')='on' autovacuum,current_setting('track_counts')='on' track_counts,current_setting('default_transaction_read_only')='on' default_read_only,current_setting('autovacuum_freeze_max_age')::bigint freeze_max_age,pg_has_role(current_user,'pg_read_all_stats','MEMBER') full_activity_visibility,pg_is_in_recovery() in_recovery,pg_database_size(current_database())::text database_bytes,age(datfrozenxid)::bigint transaction_id_age,(SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r' AND COALESCE(c.reloptions,'{}'::text[]) @> ARRAY['autovacuum_enabled=false']) disabled_table_vacuum_count FROM pg_database WHERE datname=current_database()`,[schema])).rows[0];
  const activity=(await db.query(`SELECT COUNT(*)::text connections,COUNT(*) FILTER(WHERE state='active')::text active,COUNT(*) FILTER(WHERE state LIKE 'idle in transaction%')::text idle_in_transaction,COUNT(*) FILTER(WHERE wait_event_type='Lock')::text lock_waiters,COALESCE(MAX(GREATEST(0,EXTRACT(EPOCH FROM clock_timestamp()-xact_start)*1000))::bigint,0)::text oldest_transaction_ms FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()`)).rows[0];
  const tables=(await db.query(`SELECT s.relname table_name,s.n_live_tup::text estimated_live_rows,s.n_dead_tup::text estimated_dead_rows,s.last_vacuum,s.last_autovacuum,s.last_analyze,s.last_autoanalyze,pg_total_relation_size(s.relid)::text total_bytes,COALESCE(c.reloptions,'{}'::text[]) @> ARRAY['autovacuum_enabled=false'] autovacuum_disabled FROM pg_stat_user_tables s JOIN pg_class c ON c.oid=s.relid WHERE s.schemaname=$1 ORDER BY s.n_dead_tup DESC,s.relname LIMIT 20`,[schema])).rows;
  const warnings:string[]=[];
  if(!settings.autovacuum)warnings.push('AUTOVACUUM_DISABLED');if(!settings.track_counts)warnings.push('TABLE_STATISTICS_DISABLED');
  if(settings.in_recovery||settings.default_read_only)warnings.push('DATABASE_READ_ONLY');
  if(!settings.full_activity_visibility)warnings.push('ACTIVITY_DETAILS_RESTRICTED');
  if(safePostgresInteger(settings.disabled_table_vacuum_count)>0)warnings.push('TABLE_AUTOVACUUM_DISABLED');
  return {engine:'postgres',integration_only:schema!=='repaid',application_wide_ready:schema==='repaid'&&(await postgresReadiness(db,schema)).ready,server_version_num:safePostgresInteger(settings.version),database_bytes:String(settings.database_bytes),pool:db.metrics(),settings:{max_connections:safePostgresInteger(settings.max_connections),autovacuum:settings.autovacuum,track_counts:settings.track_counts,default_read_only:settings.default_read_only,in_recovery:settings.in_recovery,freeze_max_age:safePostgresInteger(settings.freeze_max_age),disabled_table_vacuum_count:safePostgresInteger(settings.disabled_table_vacuum_count)},transaction_id_age:safePostgresInteger(settings.transaction_id_age),activity:{connections:safePostgresInteger(activity.connections),active:safePostgresInteger(activity.active),idle_in_transaction:safePostgresInteger(activity.idle_in_transaction),lock_waiters:safePostgresInteger(activity.lock_waiters),oldest_transaction_ms:safePostgresInteger(activity.oldest_transaction_ms),full_visibility:settings.full_activity_visibility===true},tables,warnings,statistics:'estimates; counters may lag or reset',integrity:'not_run_by_this_lightweight_probe',backup_and_target_recovery:'require_separate_verified_evidence'};
 },{isolation:'repeatable read',readOnly:true});
}
