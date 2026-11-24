import {postgresRelation} from './postgres-auth';
import {postgresWarrantyBranch} from './pg-warranty';
import type {PostgresDatabase} from './postgres';

export function postgresWarrantyStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 const branch=postgresWarrantyBranch(schema);
 const guard=`DECLARE actor bigint; target bigint; parent record;
 BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'Warranty evidence must be archived, never deleted' USING ERRCODE='23514'; END IF;
 actor:=NULLIF(current_setting('repaid.warranty_actor',true),'')::bigint;
 IF TG_TABLE_NAME='warranties' THEN
  IF TG_OP='INSERT' THEN
   target:=NEW.branch_id;
   IF NEW.customer_id IS NULL OR NOT EXISTS(SELECT 1 FROM ${q('customer_branch_access')} WHERE customer_id=NEW.customer_id AND branch_id=target)
    OR (NEW.ticket_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('repair_tickets')} WHERE id=NEW.ticket_id AND customer_id=NEW.customer_id AND branch_id=target))
    OR (NEW.invoice_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('invoices')} WHERE id=NEW.invoice_id AND customer_id=NEW.customer_id AND branch_id=target))
    OR (NEW.sale_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('sales')} WHERE id=NEW.sale_id AND customer_id=NEW.customer_id AND branch_id=target))
    OR (NEW.part_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('parts')} WHERE id=NEW.part_id AND is_active=1))
    OR NEW.kind IS NULL OR NEW.kind NOT IN ('repair','part','sale') THEN RAISE EXCEPTION 'Warranty source ownership differs' USING ERRCODE='23514'; END IF;
  ELSE
   SELECT ${branch} INTO target FROM ${q('warranties')} w WHERE w.id=OLD.id;
   IF (to_jsonb(NEW)-ARRAY['start_date','end_date','days','terms','covered','excluded','status','version','deleted_at','deleted_by','deletion_reason']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['start_date','end_date','days','terms','covered','excluded','status','version','deleted_at','deleted_by','deletion_reason']) THEN RAISE EXCEPTION 'Warranty source evidence is immutable' USING ERRCODE='23514'; END IF;
   IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL AND EXISTS(SELECT 1 FROM ${q('warranty_claims')} WHERE warranty_id=OLD.id AND deleted_at IS NULL AND status IN ('open','investigating')) THEN RAISE EXCEPTION 'Open claims prevent warranty archival' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.start_date IS NULL OR NEW.end_date IS NULL OR NEW.start_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR NEW.end_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR NEW.days IS NULL OR NEW.days NOT BETWEEN 1 AND 3650 OR NEW.end_date::date-NEW.start_date::date<>NEW.days OR NEW.status IS NULL OR NEW.status NOT IN ('active','cancelled') OR length(NEW.terms)>4000 OR length(NEW.covered)>4000 OR length(NEW.excluded)>4000 THEN RAISE EXCEPTION 'Invalid warranty period or terms' USING ERRCODE='23514'; END IF;
 ELSE
  SELECT w.*,${branch} resolved_branch INTO parent FROM ${q('warranties')} w WHERE w.id=NEW.warranty_id FOR UPDATE OF w;
  target:=parent.resolved_branch;
  IF parent.id IS NULL OR parent.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Active warranty parent required' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' AND (parent.status<>'active' OR parent.end_date<(clock_timestamp() AT TIME ZONE 'UTC')::date::text OR parent.start_date>(clock_timestamp() AT TIME ZONE 'UTC')::date::text OR NEW.user_id IS DISTINCT FROM actor OR (NEW.ticket_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('repair_tickets')} WHERE id=NEW.ticket_id AND customer_id=parent.customer_id AND branch_id=target))) THEN RAISE EXCEPTION 'Claim requires current valid coverage and matching ownership' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' AND (to_jsonb(NEW)-ARRAY['reason','status','resolution','cost','version','deleted_at','deleted_by','deletion_reason']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['reason','status','resolution','cost','version','deleted_at','deleted_by','deletion_reason']) THEN RAISE EXCEPTION 'Claim source evidence is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.reason IS NULL OR length(btrim(NEW.reason)) NOT BETWEEN 3 AND 4000 OR NEW.cost IS NULL OR NEW.cost NOT BETWEEN 0 AND 9007199254740991 OR NEW.status IS NULL OR NEW.status NOT IN ('open','investigating','resolved','rejected') OR length(NEW.resolution)>4000 OR (NEW.status IN ('resolved','rejected') AND COALESCE(length(btrim(NEW.resolution)),0)=0) THEN RAISE EXCEPTION 'Invalid warranty claim state' USING ERRCODE='23514'; END IF;
 END IF;
 IF target IS NULL OR actor IS NULL OR NOT EXISTS(SELECT 1 FROM ${q('users')} u JOIN ${q('branches')} b ON b.id=target AND b.is_active=1 WHERE u.id=actor AND u.is_active=1 AND (u.role IN ('owner','admin') OR u.branch_id=target)) THEN RAISE EXCEPTION 'Current warranty actor and branch required' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' AND (NEW.version IS DISTINCT FROM 0 OR NEW.deleted_at IS NOT NULL OR NEW.deleted_by IS NOT NULL OR NEW.deletion_reason IS NOT NULL) THEN RAISE EXCEPTION 'New warranty evidence cannot be archived or versioned' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.version IS DISTINCT FROM OLD.version+1 THEN RAISE EXCEPTION 'Warranty version must advance exactly once' USING ERRCODE='23514'; END IF;
  IF OLD.deleted_at IS NOT NULL AND (NEW.deleted_at IS NOT NULL OR (to_jsonb(NEW)-ARRAY['version','deleted_at','deleted_by','deletion_reason']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['version','deleted_at','deleted_by','deletion_reason'])) THEN RAISE EXCEPTION 'Archived evidence must be restored before editing' USING ERRCODE='23514'; END IF;
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL AND (to_jsonb(NEW)-ARRAY['version','deleted_at','deleted_by','deletion_reason']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['version','deleted_at','deleted_by','deletion_reason']) THEN RAISE EXCEPTION 'Archival cannot alter original evidence' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.deleted_at IS NULL AND (NEW.deleted_by IS NOT NULL OR NEW.deletion_reason IS NOT NULL) OR NEW.deleted_at IS NOT NULL AND (NEW.deleted_by IS DISTINCT FROM actor OR COALESCE(length(btrim(NEW.deletion_reason)),0) NOT BETWEEN 3 AND 1000) THEN RAISE EXCEPTION 'Warranty archival provenance required' USING ERRCODE='23514'; END IF;
 RETURN NEW; END`;
 const audit=`DECLARE target bigint; BEGIN
 IF TG_TABLE_NAME='warranties' THEN SELECT ${branch} INTO target FROM ${q('warranties')} w WHERE w.id=NEW.id;
 ELSE SELECT ${branch} INTO target FROM ${q('warranties')} w WHERE w.id=NEW.warranty_id; END IF;
 INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id,"before","after",branch_id) VALUES(NULLIF(current_setting('repaid.warranty_actor',true),'')::bigint,CASE WHEN TG_OP='INSERT' THEN 'create' WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'archive' WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN 'restore' ELSE 'update' END,CASE WHEN TG_TABLE_NAME='warranties' THEN 'warranty' ELSE 'warranty_claim' END,NEW.id,CASE WHEN TG_OP='INSERT' THEN NULL ELSE to_jsonb(OLD)::text END,to_jsonb(NEW)::text,target);
 RETURN NULL; END`;
 return [
  `CREATE FUNCTION ${q('repaid_warranty_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $warranty$${guard}$warranty$`,
  `CREATE FUNCTION ${q('repaid_warranty_audit')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $warranty$${audit}$warranty$`,
  ...['warranties','warranty_claims'].flatMap(table=>[
   `DROP TRIGGER repaid_unported_write ON ${q(table)}`,
   `CREATE TRIGGER repaid_warranty_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q(table)} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_warranty_guard')}()`,
   `CREATE TRIGGER repaid_warranty_truncate BEFORE TRUNCATE ON ${q(table)} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_warranty_guard')}()`,
   `CREATE TRIGGER repaid_warranty_audit AFTER INSERT OR UPDATE ON ${q(table)} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_warranty_audit')}()`,
  ]),
  `CREATE INDEX repaid_warranty_claim_parent ON ${q('warranty_claims')}(warranty_id,status,id) WHERE deleted_at IS NULL`,
 ];
}

export async function verifyPostgresWarrantyGuards(db:PostgresDatabase,schema:string){
 const statements=postgresWarrantyStatements(schema);
 for(const [index,name]of ['repaid_warranty_guard','repaid_warranty_audit'].entries()){
  const rows=(await db.query(`SELECT p.prosrc,p.prosecdef,p.provolatile,p.pronargs,p.prorettype::regtype::text result,p.proconfig,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname=$2`,[schema,name])).rows,f=rows[0];
  if(rows.length!==1||f.prosrc!==statements[index].split('$warranty$')[1]||f.prosecdef||f.provolatile!=='v'||f.pronargs!==0||f.result!=='trigger'||f.lanname!=='plpgsql'||JSON.stringify(f.proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Native warranty function missing or altered: '+name);
 }
 for(const table of ['warranties','warranty_claims']){
  const rows=(await db.query(`SELECT t.tgname,t.tgtype,t.tgenabled,t.tgnargs,t.tgqual IS NOT NULL conditional,t.tgdeferrable,t.tginitdeferred,p.proname,nf.nspname function_schema FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname=$2 AND NOT t.tgisinternal`,[schema,table])).rows;
  for(const [name,mask,fn]of [['repaid_warranty_guard',31,'repaid_warranty_guard'],['repaid_warranty_truncate',34,'repaid_warranty_guard'],['repaid_warranty_audit',21,'repaid_warranty_audit']]as const){const r=rows.find(row=>row.tgname===name);if(!r||r.tgtype!==mask||r.tgenabled!=='O'||r.tgnargs!==0||r.conditional||r.tgdeferrable||r.tginitdeferred||r.proname!==fn||r.function_schema!==schema)throw Error('Native warranty trigger missing or altered: '+table+'.'+name);}
  if(rows.some(r=>r.tgname==='repaid_unported_write'))throw Error('Native warranty write fence remains');
 }
 return {verified:true};
}
