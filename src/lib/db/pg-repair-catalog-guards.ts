import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

export const REPAIR_CATALOG_TABLES=['services','repair_tariffs','repair_templates','intake_questions'] as const;
export function postgresRepairCatalogStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 const guard=`DECLARE actor bigint;v jsonb;old_v jsonb;BEGIN
 IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'Catalog truncate forbidden' USING ERRCODE='23514';END IF;
 actor:=NULLIF(current_setting('repaid.catalog_actor',true),'')::bigint;
 IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM ${q('users')} u WHERE u.id=actor AND u.is_active=1 AND (u.role IN ('owner','admin') OR EXISTS(SELECT 1 FROM ${q('branches')} b WHERE b.id=u.branch_id AND b.is_active=1)) AND (u.role IN ('owner','admin') OR EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='allow' AND p.perm IN ('settings.edit','settings.*','*'))) AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='deny' AND p.perm IN ('settings.edit','settings.*','*'))) THEN RAISE EXCEPTION 'Current settings editor required' USING ERRCODE='23514';END IF;
 IF TG_OP='DELETE' THEN
  IF TG_TABLE_NAME='intake_questions' THEN RAISE EXCEPTION 'Questions must be deactivated' USING ERRCODE='23514';END IF;
  IF TG_TABLE_NAME='services' AND EXISTS(SELECT 1 FROM ${q('ticket_items')} WHERE kind='service' AND ref_id=OLD.id) THEN RAISE EXCEPTION 'Used service history retained' USING ERRCODE='23514';END IF;
  RETURN OLD;
 END IF;
 v:=to_jsonb(NEW);
 IF TG_OP='UPDATE' THEN old_v:=to_jsonb(OLD);IF v->'id' IS DISTINCT FROM old_v->'id' OR v->'created_by' IS DISTINCT FROM old_v->'created_by' OR v->'created_at' IS DISTINCT FROM old_v->'created_at' THEN RAISE EXCEPTION 'Catalog identity immutable' USING ERRCODE='23514';END IF;END IF;
 IF v?'is_active' AND (v->>'is_active')::bigint NOT IN (0,1) THEN RAISE EXCEPTION 'Invalid active state' USING ERRCODE='23514';END IF;
 IF TG_TABLE_NAME IN ('services','repair_templates') AND (COALESCE(length(btrim(v->>'name')),0) NOT BETWEEN 1 AND 180) THEN RAISE EXCEPTION 'Catalog name required' USING ERRCODE='23514';END IF;
 IF TG_TABLE_NAME='services' THEN
  IF NEW.price IS NULL OR NEW.price NOT BETWEEN 0 AND 9007199254740991 OR NEW.cost IS NULL OR NEW.cost NOT BETWEEN 0 AND 9007199254740991 OR NEW.warranty_days IS NULL OR NEW.warranty_days NOT BETWEEN 0 AND 36500 OR NEW.duration_min<0 THEN RAISE EXCEPTION 'Invalid service values' USING ERRCODE='23514';END IF;
 ELSIF TG_TABLE_NAME='repair_tariffs' THEN
  IF COALESCE(length(btrim(NEW.device_type)),0) NOT BETWEEN 1 AND 60 OR COALESCE(length(btrim(NEW.title)),0) NOT BETWEEN 1 AND 160 OR NEW.labor_price IS NULL OR NEW.labor_price NOT BETWEEN 0 AND 9007199254740991 OR NEW.warranty_days IS NULL OR NEW.warranty_days NOT BETWEEN 0 AND 36500 OR NEW.duration_min<0 OR TG_OP='INSERT' AND NEW.created_by IS DISTINCT FROM actor OR TG_OP='UPDATE' AND NEW.updated_by IS DISTINCT FROM actor THEN RAISE EXCEPTION 'Invalid tariff values' USING ERRCODE='23514';END IF;
 ELSIF TG_TABLE_NAME='repair_templates' THEN
  IF NEW.est_cost<0 OR NEW.est_cost>9007199254740991 OR NEW.est_duration_hours<0 OR NEW.use_count IS NULL OR NEW.use_count NOT BETWEEN 0 AND 9007199254740991 OR jsonb_typeof(NEW.services::jsonb) IS DISTINCT FROM 'array' OR jsonb_typeof(NEW.parts::jsonb) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid repair template' USING ERRCODE='23514';END IF;
 ELSE
  IF COALESCE(length(btrim(NEW.label)),0) NOT BETWEEN 1 AND 500 OR NEW.type IS NULL OR NEW.type NOT IN ('text','textarea','select','boolean','number','date') OR NEW.is_required IS NULL OR NEW.is_required NOT IN (0,1) OR NEW.show_on_receipt IS NULL OR NEW.show_on_receipt NOT IN (0,1) OR NEW.sort IS NULL OR NEW.sort<0 OR jsonb_typeof(NEW.options::jsonb) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid intake question' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;END`;
 const audit=`DECLARE v jsonb;actor bigint;BEGIN v:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;actor:=NULLIF(current_setting('repaid.catalog_actor',true),'')::bigint;INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id,"before","after",branch_id) SELECT actor,CASE WHEN TG_OP='INSERT' THEN 'create' WHEN TG_OP='DELETE' THEN 'delete' ELSE 'edit' END,CASE TG_TABLE_NAME WHEN 'services' THEN 'service' WHEN 'repair_tariffs' THEN 'repair_tariff' WHEN 'repair_templates' THEN 'repair_template' ELSE 'intake_question' END,(v->>'id')::bigint,CASE WHEN TG_OP='INSERT' THEN NULL ELSE to_jsonb(OLD)::text END,CASE WHEN TG_OP='DELETE' THEN NULL ELSE to_jsonb(NEW)::text END,u.branch_id FROM ${q('users')} u WHERE u.id=actor;RETURN NULL;END`;
 return [
  `CREATE FUNCTION ${q('repaid_repair_catalog_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $catalog$${guard}$catalog$`,
  `CREATE FUNCTION ${q('repaid_repair_catalog_audit')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $catalog$${audit}$catalog$`,
  ...REPAIR_CATALOG_TABLES.flatMap(table=>[
   `DROP TRIGGER repaid_unported_write ON ${q(table)}`,
   `CREATE TRIGGER repaid_repair_catalog_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q(table)} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_repair_catalog_guard')}()`,
   `CREATE TRIGGER repaid_repair_catalog_truncate BEFORE TRUNCATE ON ${q(table)} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_repair_catalog_guard')}()`,
   `CREATE TRIGGER repaid_repair_catalog_audit AFTER INSERT OR UPDATE OR DELETE ON ${q(table)} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_repair_catalog_audit')}()`,
  ]),
 ];
}
export async function verifyPostgresRepairCatalogGuards(db:PostgresDatabase,schema:string){
 const statements=postgresRepairCatalogStatements(schema);
 for(const [index,name]of ['repaid_repair_catalog_guard','repaid_repair_catalog_audit'].entries()){
  const result=await db.query(`SELECT p.prosrc,p.prosecdef,p.pronargs,p.proconfig,p.provolatile,p.prorettype::regtype::text result,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname=$2`,[schema,name]),row=result.rows[0];
  if(result.rowCount!==1||row.prosrc!==statements[index].split('$catalog$')[1]||row.prosecdef||row.pronargs!==0||row.provolatile!=='v'||row.result!=='trigger'||row.lanname!=='plpgsql'||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Repair catalog function missing or altered');
 }
 for(const table of REPAIR_CATALOG_TABLES){const rows=(await db.query(`SELECT t.tgname,t.tgtype,t.tgenabled,t.tgnargs,t.tgqual IS NOT NULL conditional,t.tgdeferrable,t.tginitdeferred,p.proname,nf.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname=$2 AND NOT t.tgisinternal`,[schema,table])).rows;
  for(const [name,mask]of [['repaid_repair_catalog_guard',31],['repaid_repair_catalog_truncate',34],['repaid_repair_catalog_audit',29]] as const){const row=rows.find(r=>r.tgname===name);if(!row||row.tgtype!==mask||row.tgenabled!=='O'||row.tgnargs!==0||row.conditional||row.tgdeferrable||row.tginitdeferred||row.proname!==(name==='repaid_repair_catalog_truncate'?'repaid_repair_catalog_guard':name)||row.nspname!==schema)throw Error('Repair catalog trigger missing or altered');}
  if(rows.some(row=>row.tgname==='repaid_unported_write'))throw Error('Repair catalog write fence remains');
 }
 return {verified:true};
}
