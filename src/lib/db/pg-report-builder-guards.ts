import {postgresMultiRoleGuardBody,postgresMultiRoleSchema} from './pg-multi-role-guards';
const SOURCE_PERMISSIONS={"repairs":"repairs.view","invoices":"invoices.view","sales":"sales.view","payments":"payments.view","parts":"inventory.view","customers":"customers.view"};
// Frozen role defaults are part of this migration, independent of future role edits.
const ROLE_DEFAULTS:Record<string,string[]>={"reports.view":["owner","admin","manager","inventory","accountant"],"repairs.view":["owner","admin","manager","repair_manager","reception","technician","accountant"],"invoices.view":["owner","admin","manager","reception","accountant","sales"],"sales.view":["owner","admin","manager","reception","accountant","sales"],"payments.view":["owner","admin","manager","reception","accountant","sales"],"inventory.view":["owner","admin","manager","repair_manager","technician","inventory","sales"],"customers.view":["owner","admin","manager","repair_manager","reception","technician","accountant","sales"]};
import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

export function postgresReportBuilderStatements(schema:string){
 const q=(table:string)=>postgresRelation(schema,table),literal=(text:string)=>"'"+text.replaceAll("'","''")+"'",permission=(perm:string)=>{
  const keys=[perm,perm.split('.')[0]+'.*','*'].map(literal).join(','),roles=ROLE_DEFAULTS[perm].map(literal);return `(NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=actor AND p.effect='deny' AND p.perm IN (${keys})) AND (u.role IN (${roles.join(',')}) OR EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=actor AND p.effect='allow' AND p.perm IN (${keys}))))`;
 },sourcePermission=`CASE NEW.source ${Object.entries(SOURCE_PERMISSIONS).map(([source,perm])=>'WHEN '+literal(source)+' THEN '+permission(perm)).join(' ')} ELSE FALSE END`;
 const guard=`DECLARE actor bigint;u record;BEGIN
 IF TG_OP IN ('UPDATE','TRUNCATE') THEN RAISE EXCEPTION 'Saved report identity is immutable; create a new definition' USING ERRCODE='23514';END IF;
 actor:=NULLIF(current_setting('repaid.report_actor',true),'')::bigint;SELECT * INTO u FROM ${q('users')} WHERE id=actor;
 IF u.id IS NULL OR u.is_active<>1 OR NOT ${permission('reports.view')} OR u.role NOT IN ('owner','admin') AND NOT EXISTS(SELECT 1 FROM ${q('branches')} WHERE id=u.branch_id AND is_active=1) THEN RAISE EXCEPTION 'Current authorized report actor required' USING ERRCODE='23514';END IF;
 IF TG_OP='DELETE' THEN
  IF u.role NOT IN ('owner','admin') AND (OLD.user_id IS DISTINCT FROM actor OR OLD.branch_id IS DISTINCT FROM u.branch_id) THEN RAISE EXCEPTION 'Only report author in the current branch can remove this definition' USING ERRCODE='23514';END IF;RETURN OLD;
 END IF;
 IF NEW.user_id IS DISTINCT FROM actor OR NEW.branch_id IS NULL AND u.role NOT IN ('owner','admin') OR NEW.branch_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('branches')} WHERE id=NEW.branch_id AND is_active=1) OR u.role NOT IN ('owner','admin') AND NEW.branch_id IS DISTINCT FROM u.branch_id OR NOT (${sourcePermission}) OR COALESCE(length(btrim(NEW.name)),0) NOT BETWEEN 1 AND 160 OR NEW.config IS NULL OR length(NEW.config)>16000 OR jsonb_typeof(NEW.config::jsonb) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid scoped saved report definition' USING ERRCODE='23514';END IF;RETURN NEW;END`;
 const audit=`DECLARE row_data jsonb;BEGIN row_data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;INSERT INTO ${q('audit_logs')}(user_id,branch_id,action,entity,entity_id,"before","after") VALUES(NULLIF(current_setting('repaid.report_actor',true),'')::bigint,(row_data->>'branch_id')::bigint,CASE WHEN TG_OP='INSERT' THEN 'create' ELSE 'delete' END,'saved_report',(row_data->>'id')::bigint,CASE WHEN TG_OP='DELETE' THEN row_data::text ELSE NULL END,CASE WHEN TG_OP='INSERT' THEN row_data::text ELSE NULL END);RETURN NULL;END`;
 return [
  `CREATE FUNCTION ${q('repaid_report_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $report$${guard}$report$`,
  `CREATE FUNCTION ${q('repaid_report_audit')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $report$${audit}$report$`,
  `DROP TRIGGER repaid_unported_write ON ${q('saved_reports')}`,
  `CREATE TRIGGER repaid_report_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q('saved_reports')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_report_guard')}()`,
  `CREATE TRIGGER repaid_report_truncate BEFORE TRUNCATE ON ${q('saved_reports')} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_report_guard')}()`,
  `CREATE TRIGGER repaid_report_audit AFTER INSERT OR DELETE ON ${q('saved_reports')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_report_audit')}()`,
  `CREATE INDEX pg_saved_reports_branch_history ON ${q('saved_reports')}(branch_id,id DESC)`,
 ];
}
export async function verifyPostgresReportBuilderGuards(db:PostgresDatabase,schema:string){
 const multiRoles=await postgresMultiRoleSchema(db,schema);
 const statements=postgresReportBuilderStatements(schema);
 for(const [index,name]of ['repaid_report_guard','repaid_report_audit'].entries()){
  const rows=(await db.query(`SELECT p.prosrc,p.prosecdef,p.pronargs,p.provolatile,p.proconfig,p.prorettype::regtype::text result,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname=$2`,[schema,name])).rows;
  if(rows.length!==1||rows[0].prosrc!==(multiRoles?postgresMultiRoleGuardBody(name,statements[index].split('$report$')[1]):statements[index].split('$report$')[1])||rows[0].prosecdef||rows[0].pronargs!==0||rows[0].provolatile!=='v'||rows[0].result!=='trigger'||rows[0].lanname!=='plpgsql'||JSON.stringify(rows[0].proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Native saved report guard missing or altered');
 }
 const rows=(await db.query(`SELECT t.tgname,t.tgenabled,t.tgtype,t.tgnargs,t.tgqual IS NOT NULL conditional,t.tgdeferrable,t.tginitdeferred,p.proname,nf.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname='saved_reports' AND NOT t.tgisinternal`,[schema])).rows;
 for(const [name,mask,fn]of [['repaid_report_guard',31,'repaid_report_guard'],['repaid_report_truncate',34,'repaid_report_guard'],['repaid_report_audit',13,'repaid_report_audit']]){const row=rows.find(r=>r.tgname===name);if(!row||row.tgenabled!=='O'||row.tgtype!==mask||row.tgnargs!==0||row.conditional||row.tgdeferrable||row.tginitdeferred||row.proname!==fn||row.nspname!==schema)throw Error('Native saved report trigger missing or altered');}if(rows.some(row=>row.tgname==='repaid_unported_write'))throw Error('Saved report fence remains');return {verified:true};
}
