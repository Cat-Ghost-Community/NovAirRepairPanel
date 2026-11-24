import {createHash} from 'node:crypto';
import {postgresRelation} from './postgres-auth';
import {verifyPostgresMigrations} from './pg-migrations';
import {verifyPostgresLedgerEvidence} from './postgres-ledger-proof';
import {readPostgresDeploymentState,recordPostgresDeploymentState} from './pg-deployment-state';
import {verifyLinuxRecoveryCredential} from './postgres-linux-recovery';
import type {PostgresDatabase} from './postgres';
import {lockPostgresFinancialExclusive} from './pg-financial-admission';

export type PromotionTarget={database:string;schema:string;dump_sha256:string;encryption_key_sha256:string};
/** Publication fences the retained source at the SQL connection boundary.
 * Pre-publication rollback restores access; business rows and table grants stay intact. */
export function postgresSourceConnectionFenceStatements(database:string,roles:{migrator:string;web:string;queue:string},fenced:boolean){
 const suffix=roles.migrator.slice('repaid_migrator_'.length);
 if(!/^repaid_(?:live|opening)_[a-f0-9]{24}$/.test(database)||!/^repaid_migrator_[a-f0-9]{24}$/.test(roles.migrator)||roles.web!=='repaid_web_'+suffix||roles.queue!=='repaid_queue_'+suffix)throw Error('Exact owned source and installation SQL roles required');
 return [
 `DO $fence$ BEGIN IF current_database()<>'postgres' OR NOT EXISTS(SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname='${database}' AND r.rolname='${roles.migrator}') THEN RAISE EXCEPTION 'Original source migration ownership required';END IF;END $fence$`,
 `ALTER DATABASE "${database}" ALLOW_CONNECTIONS ${fenced?'false':'true'}`,
 `${fenced?'REVOKE':'GRANT'} CONNECT ON DATABASE "${database}" ${fenced?'FROM':'TO'} "${roles.web}","${roles.queue}"`,
 ...(fenced?[`REVOKE CONNECT ON DATABASE "${database}" FROM PUBLIC`,`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='${database}' AND pid<>pg_backend_pid()`]:[]),
 ];
}
/** An empty replacement is a new bootstrap, never a restored accounting state.
 * Its pre-reset encrypted recovery proof belongs to operator custody instead. */
export async function verifyPostgresFreshTarget(db:PostgresDatabase,target:{database:string;schema:string},migrationRole:string){
 if(!/^repaid_live_[a-f0-9]{24}$/.test(target.database)||target.schema!=='repaid'||!/^repaid_migrator_[a-f0-9]{24}$/.test(migrationRole))throw Error('Exact fresh replacement identity required');
 const work=async()=>{
  const actual=(await db.query(`SELECT current_database() database,current_user actor,r.rolsuper,r.rolcreatedb,r.rolcreaterole,r.rolreplication,r.rolbypassrls FROM pg_roles r WHERE r.rolname=current_user`)).rows[0];if(actual.database!==target.database||actual.actor!==migrationRole||['rolsuper','rolcreatedb','rolcreaterole','rolreplication','rolbypassrls'].some(key=>actual[key]===true))throw Error('Fresh replacement requires its non-superuser migration owner');
  if((await db.query(`SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname=current_database() AND r.rolname<>current_user UNION ALL SELECT 1 FROM pg_namespace n JOIN pg_roles r ON r.oid=n.nspowner WHERE n.nspname=$1 AND r.rolname<>current_user UNION ALL SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname=$1 AND c.relkind IN ('r','p','S','v','m') AND r.rolname<>current_user UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner WHERE n.nspname=$1 AND r.rolname<>current_user LIMIT 1`,[target.schema])).rowCount||(await db.query('SELECT 1 FROM pg_event_trigger LIMIT 1')).rowCount)throw Error('Fresh replacement ownership differs from original migration custody');
  await verifyPostgresMigrations(db,target.schema);const state=await readPostgresDeploymentState(db,target.schema),q=(name:string)=>postgresRelation(target.schema,name);if(!state||state.mode!=='active'||state.database_name!==target.database||state.source_sha256!==null)throw Error('Actual fresh bootstrap activation required');
  if((await db.query(`SELECT count(*) n FROM ${q('users')} WHERE role='owner' AND is_active=1`)).rows[0].n!=='1'||!(await db.query(`SELECT 1 FROM ${q('audit_logs')} WHERE action='bootstrap' AND entity='user' LIMIT 1`)).rowCount)throw Error('Genuine fresh owner bootstrap required');
  const populated=await db.query(['customers','suppliers','parts','devices','repair_tickets','invoices','payments','refunds','sales','expenses','inventory_movements','accounting_journals','accounting_opening_documents','sessions','tracking_tokens','pg_recovery_jobs','messages'].map(table=>`SELECT '${table}' name WHERE EXISTS(SELECT 1 FROM ${q(table)} LIMIT 1)`).join(' UNION ALL '));if(populated.rowCount)throw Error('Fresh replacement already contains business records or sessions');
  return {verified:true,fresh_bootstrap:true,source_preserved:true};
 };
 return db.isTransaction()?work():db.transaction(work,{isolation:'repeatable read',readOnly:true});
}
/** Run as the target migration owner, never as the PostgreSQL superuser. The
 * selected restored database is separate from the preserved source database. */
export async function verifyPostgresPromotionTarget(db:PostgresDatabase,target:PromotionTarget,key:string,options:{allowActive?:boolean}={}){
 if(!/^repaid_opening_[a-f0-9]{24}$/.test(target.database)||target.schema!=='repaid'&&!/^repaid_integration_[a-f0-9]{24}$/.test(target.schema)||!/^[a-f0-9]{64}$/.test(target.dump_sha256)||!/^[a-f0-9]{64}$/i.test(key)||createHash('sha256').update(key).digest('hex')!==target.encryption_key_sha256)throw Error('Exact restored target and original authenticated application key required');
 const work=async()=>{
  const actual=(await db.query(`SELECT current_database() database,current_user actor,r.rolsuper FROM pg_roles r WHERE r.rolname=current_user`)).rows[0];
  if(actual.database!==target.database||actual.rolsuper===true)throw Error('Promotion verification requires the target non-superuser migration owner');
  const q=(name:string)=>postgresRelation(target.schema,name),owner=(await db.query(`SELECT r.rolname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname=$1 AND c.relname='pg_deployment_states'`,[target.schema])).rows[0];if(owner?.rolname!==actual.actor)throw Error('Target activation history is not owned by its actual migration role');
  if((await db.query(`SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname=current_database() AND r.rolname<>current_user UNION ALL SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname=$1 AND c.relkind IN ('r','p','S','v','m') AND r.rolname<>current_user UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner WHERE n.nspname=$1 AND r.rolname<>current_user LIMIT 1`,[target.schema])).rowCount)throw Error('Every restored database and application object must have its dedicated migration owner');
  const state=await readPostgresDeploymentState(db,target.schema);if(!state||state.database_name!==target.database||state.source_sha256!==target.dump_sha256||state.mode!=='quarantined'&&!(options.allowActive&&state.mode==='active'))throw Error('Verified current restored-copy provenance required');
  await verifyPostgresMigrations(db,target.schema);if(!(await verifyPostgresLedgerEvidence(db,target.schema)).valid)throw Error('Restored target ledger verification failed');
  if((await db.query('SELECT 1 FROM pg_event_trigger LIMIT 1')).rowCount)throw Error('Unexpected database-wide event triggers prevent promotion');
  if((await db.query(`SELECT 1 FROM ${q('sessions')} LIMIT 1`)).rowCount||(await db.query(`SELECT 1 FROM ${q('tracking_tokens')} LIMIT 1`)).rowCount||(await db.query(`SELECT 1 FROM ${q('repair_delivery_requests')} WHERE fulfilled_at IS NULL AND expires_at>0 LIMIT 1`)).rowCount||(await db.query(`SELECT 1 FROM ${q('pg_recovery_jobs')} WHERE state IN ('queued','running','needs_review') LIMIT 1`)).rowCount||(await db.query(`SELECT 1 FROM ${q('messages')} WHERE channel='sms' AND direction='out' AND status IN ('queued','sending','failed') LIMIT 1`)).rowCount)throw Error('Restored external actions have not been quarantined');
  const settings=new Map((await db.query(`SELECT key,value FROM ${q('settings')} WHERE key IN ('sms_auto_send','sms_provider','sms_api_key','smsir_api_key')`)).rows.map(row=>[String(row.key),String(row.value)]));if(settings.get('sms_auto_send')!=='0'||settings.get('sms_provider')!=='none')throw Error('Restored SMS gateway must remain disabled pending reconciliation');
  for(const name of ['sms_api_key','smsir_api_key']){const encrypted=settings.get(name);if(encrypted)verifyLinuxRecoveryCredential(encrypted,key);}
  let after='0';for(;;){const rows=(await db.query(`SELECT id,security_value_enc FROM ${q('repair_tickets')} WHERE id>$1 ORDER BY id LIMIT 500`,[after])).rows;for(const row of rows){if(row.security_value_enc)verifyLinuxRecoveryCredential(String(row.security_value_enc),key);after=String(row.id);}if(rows.length<500)break;}
  return {verified:true,database:target.database,source_preserved:true,quarantined_external_actions:true,ledger_verified:true};
 };
 return db.isTransaction()?work():db.transaction(work,{isolation:'repeatable read',readOnly:true});
}
export async function activatePostgresPromotionTarget(db:PostgresDatabase,target:PromotionTarget,key:string,reason:string){
 return db.transaction(async()=>{await lockPostgresFinancialExclusive(db,target.schema);await verifyPostgresPromotionTarget(db,target,key,{allowActive:true});return recordPostgresDeploymentState(db,target.schema,{mode:'active',sourceHash:target.dump_sha256,reason});});
}

/** SQL text is consumed only by root's peer-authenticated psql subprocess.
 * This transfers exactly one checked database/schema; REASSIGN OWNED is avoided. */
export function postgresPromotionOwnershipSql(target:{database:string;schema:string},migrationRole:string){
 if(!/^repaid_opening_[a-f0-9]{24}$/.test(target.database)||target.schema!=='repaid'&&!/^repaid_integration_[a-f0-9]{24}$/.test(target.schema)||!/^repaid_migrator_[a-f0-9]{24}$/.test(migrationRole))throw Error('Exact owned promotion identities required');
 const schema=target.schema,database=target.database,owner=migrationRole;
 return [
  `DO $promotion$ BEGIN IF current_database()<>'${database}' OR EXISTS(SELECT 1 FROM pg_event_trigger) OR NOT EXISTS(SELECT 1 FROM "${schema}".pg_deployment_states s WHERE s.id=(SELECT max(id) FROM "${schema}".pg_deployment_states) AND s.mode='quarantined' AND s.database_name=current_database()) THEN RAISE EXCEPTION 'Exact quarantined restore database without event triggers required';END IF;END $promotion$;`,
  `ALTER DATABASE "${database}" OWNER TO "${owner}";`,
  `ALTER SCHEMA "${schema}" OWNER TO "${owner}";`,
  `SELECT format('ALTER TABLE %I.%I OWNER TO %I',n.nspname,c.relname,'${owner}') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='${schema}' AND c.relkind IN ('r','p') ORDER BY c.relname`,
  '\\gexec',
  `SELECT format('ALTER %s %I.%I OWNER TO %I',CASE c.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' ELSE 'MATERIALIZED VIEW' END,n.nspname,c.relname,'${owner}') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='${schema}' AND c.relkind IN ('S','v','m') ORDER BY c.relname`,
  '\\gexec',
  `SELECT format('ALTER FUNCTION %I.%I(%s) OWNER TO %I',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),'${owner}') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='${schema}' AND p.prokind='f' ORDER BY p.proname,p.oid`,
  '\\gexec',
  'REVOKE ALL ON DATABASE "'+database+'" FROM PUBLIC;',
  'REVOKE ALL ON DATABASE "'+database+'" FROM "repaid_restore_'+owner.slice('repaid_migrator_'.length)+'";',
  `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database() AND usename='repaid_restore_${owner.slice('repaid_migrator_'.length)}' AND pid<>pg_backend_pid();`,
 ];
}
