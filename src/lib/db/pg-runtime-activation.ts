import type {PostgresDatabase} from './postgres';
import {postgresRelation} from './postgres-auth';

/** Checked at process startup, rather than granting or repairing privileges in
 * a web process. Effective ownership through role membership is also rejected. */
export async function verifyPostgresRuntimeRole(db:PostgresDatabase,schema:string){
 const row=(await db.query(`SELECT r.rolname,r.rolsuper,r.rolcreatedb,r.rolcreaterole,r.rolreplication,r.rolbypassrls,
 has_database_privilege(current_user,current_database(),'CREATE') database_create,
 has_schema_privilege(current_user,$1,'CREATE') schema_create,
 EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname=$1 AND pg_has_role(current_user,n.nspowner,'MEMBER')) schema_owner,
 EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND pg_has_role(current_user,c.relowner,'MEMBER')) object_owner,
 EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND pg_has_role(current_user,p.proowner,'MEMBER')) function_owner,
 EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname<>current_user AND pg_has_role(current_user,p.oid,'MEMBER') AND (p.rolsuper OR p.rolcreatedb OR p.rolcreaterole OR p.rolreplication OR p.rolbypassrls OR p.rolname IN ('pg_read_server_files','pg_write_server_files','pg_execute_server_program','pg_signal_backend','pg_write_all_data'))) elevated_membership,
 has_table_privilege(current_user,$2,'INSERT') receipts,has_table_privilege(current_user,$3,'INSERT') audit,
 has_table_privilege(current_user,$4,'UPDATE') repairs,has_table_privilege(current_user,$5,'INSERT') sessions
 FROM pg_roles r WHERE r.rolname=current_user`,[schema,postgresRelation(schema,'operation_receipts'),postgresRelation(schema,'audit_logs'),postgresRelation(schema,'repair_tickets'),postgresRelation(schema,'sessions')])).rows[0];
 if(!row||!/^repaid_web_[a-f0-9]{24}$/.test(String(row.rolname))||['rolsuper','rolcreatedb','rolcreaterole','rolreplication','rolbypassrls','database_create','schema_create','schema_owner','object_owner','function_owner','elevated_membership'].some(key=>row[key]===true)||['receipts','audit','repairs','sessions'].some(key=>row[key]!==true))throw Error('PostgreSQL runtime requires its dedicated non-owner application role and scoped grants');
 return {verified:true};
}

/** A copied active row is not activation: its actual database must match. This
 * inexpensive indexed check also rejects quarantine applied after startup. */
export async function assertPostgresRuntimeActivation(db:PostgresDatabase,schema:string){
 const row=(await db.query(`SELECT mode='active' AND database_name=current_database() AND NOT pg_is_in_recovery() AND current_setting('default_transaction_read_only')='off' active FROM ${postgresRelation(schema,'pg_deployment_states')} ORDER BY id DESC LIMIT 1`)).rows[0];
 if(row?.active!==true)throw Error('PostgreSQL deployment has not been explicitly activated for this database');
 return {active:true};
}
