import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

export function postgresWorkspaceStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 const body=`DECLARE actor bigint; subject bigint;
 BEGIN
 IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'Workspace truncation is prohibited' USING ERRCODE='23514'; END IF;
 actor:=NULLIF(current_setting('repaid.workspace_actor',true),'')::bigint;
 IF TG_OP='DELETE' THEN subject:=OLD.user_id; ELSE subject:=NEW.user_id; END IF;
 IF actor IS NULL OR actor IS DISTINCT FROM subject OR NOT EXISTS(SELECT 1 FROM ${q('users')} u LEFT JOIN ${q('branches')} b ON b.id=u.branch_id WHERE u.id=actor AND u.is_active=1 AND (u.role IN ('owner','admin') OR b.is_active=1)) THEN RAISE EXCEPTION 'Workspace belongs to current active account only' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('${schema}'),hashtext('workspace:'||actor::text));
 IF TG_TABLE_NAME='workspace_operations' THEN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Workspace operation receipts are immutable' USING ERRCODE='23514'; END IF;
  IF NEW.operation_key IS NULL OR NEW.operation_key !~ '^[A-Za-z0-9_-]{8,128}$' OR NEW.request_hash IS NULL OR NEW.request_hash !~ '^[a-f0-9]{64}$' OR NEW.result_json IS NULL OR jsonb_typeof(NEW.result_json::jsonb)<>'object' OR (NEW.result_json::jsonb->'ok') IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Invalid workspace receipt' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='workspace_preferences' THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Workspace preferences require a versioned reset' USING ERRCODE='23514'; END IF;
  IF NEW.settings IS NULL OR length(NEW.settings)>20000 OR jsonb_typeof(NEW.settings::jsonb)<>'object' OR NEW.version IS NULL OR (TG_OP='INSERT' AND NEW.version<>1) OR (TG_OP='UPDATE' AND (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.version IS DISTINCT FROM OLD.version+1)) THEN RAISE EXCEPTION 'Invalid versioned workspace preferences' USING ERRCODE='23514'; END IF;
 ELSE
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.title IS NULL OR length(btrim(NEW.title)) NOT BETWEEN 1 AND 200 OR NEW.priority IS NULL OR NEW.priority NOT IN ('normal','urgent') OR NEW.done IS NULL OR NEW.done NOT IN (0,1) OR NEW.version IS NULL OR (NEW.due_date IS NOT NULL AND NOT ${q('repaid_iso_date')}(NEW.due_date)) THEN RAISE EXCEPTION 'Invalid workspace task' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' AND (NEW.version<>0 OR NEW.done<>0) THEN RAISE EXCEPTION 'New workspace task must be open and unversioned' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-ARRAY['done','version']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['done','version']) OR NEW.version IS DISTINCT FROM OLD.version+1 OR NEW.done IS NOT DISTINCT FROM OLD.done) THEN RAISE EXCEPTION 'Task identity is immutable; completion must advance version' USING ERRCODE='23514'; END IF;
  IF NEW.done=0 AND (TG_OP='INSERT' OR OLD.done<>0) AND (SELECT COUNT(*) FROM ${q('workspace_tasks')} WHERE user_id=actor AND done=0)>=100 THEN RAISE EXCEPTION 'Workspace open-task limit exceeded' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW; END`;
 return [
  `CREATE FUNCTION ${q('repaid_workspace_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $workspace$${body}$workspace$`,
  ...['workspace_preferences','workspace_tasks','workspace_operations'].flatMap(table=>[
   `DROP TRIGGER repaid_unported_write ON ${q(table)}`,
   `CREATE TRIGGER repaid_workspace_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q(table)} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_workspace_guard')}()`,
   `CREATE TRIGGER repaid_workspace_truncate BEFORE TRUNCATE ON ${q(table)} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_workspace_guard')}()`,
  ]),
 ];
}

export async function verifyPostgresWorkspaceGuards(db:PostgresDatabase,schema:string){
 const rows=(await db.query(`SELECT p.prosrc,p.prosecdef,p.provolatile,p.pronargs,p.prorettype::regtype::text result,p.proconfig,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname='repaid_workspace_guard'`,[schema])).rows,f=rows[0];
 if(rows.length!==1||f.prosrc!==postgresWorkspaceStatements(schema)[0].split('$workspace$')[1]||f.prosecdef||f.provolatile!=='v'||f.pronargs!==0||f.result!=='trigger'||f.lanname!=='plpgsql'||JSON.stringify(f.proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Native workspace guard missing or altered');
 for(const table of ['workspace_preferences','workspace_tasks','workspace_operations']){
  const triggers=(await db.query(`SELECT t.tgname,t.tgtype,t.tgenabled,t.tgnargs,t.tgqual IS NOT NULL conditional,t.tgdeferrable,t.tginitdeferred,p.proname,nf.nspname function_schema FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname=$2 AND NOT t.tgisinternal`,[schema,table])).rows;
  for(const [name,mask]of [['repaid_workspace_guard',31],['repaid_workspace_truncate',34]]as const){const r=triggers.find(row=>row.tgname===name);if(!r||r.tgtype!==mask||r.tgenabled!=='O'||r.tgnargs!==0||r.conditional||r.tgdeferrable||r.tginitdeferred||r.proname!=='repaid_workspace_guard'||r.function_schema!==schema)throw Error('Native workspace trigger missing or altered: '+table+'.'+name);}
  if(triggers.some(r=>r.tgname==='repaid_unported_write'))throw Error('Workspace write fence remains');
 }
 return {verified:true};
}
