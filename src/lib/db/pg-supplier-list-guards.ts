import {postgresMultiRoleGuardBody,postgresMultiRoleSchema} from './pg-multi-role-guards';
import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

export function postgresSupplierListStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 const guard=`DECLARE actor bigint;capability text;v jsonb;old_v jsonb;BEGIN
 IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'Purchase planning history cannot be truncated' USING ERRCODE='23514';END IF;
 actor:=NULLIF(current_setting('repaid.supplier_list_actor',true),'')::bigint;capability:=current_setting('repaid.supplier_list_permission',true);
 v:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 IF actor IS NULL OR capability IS NULL OR capability NOT IN ('suppliers.manage','purchasing.manage') OR NOT EXISTS(SELECT 1 FROM ${q('users')} u WHERE u.id=actor AND u.is_active=1 AND (u.role IN ('owner','admin') OR u.branch_id=(v->>'branch_id')::bigint) AND EXISTS(SELECT 1 FROM ${q('branches')} b WHERE b.id=(v->>'branch_id')::bigint AND b.is_active=1) AND (u.role IN ('owner','admin','manager','inventory') OR EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='allow' AND p.perm IN (capability,split_part(capability,'.',1)||'.*','*'))) AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='deny' AND p.perm IN (capability,split_part(capability,'.',1)||'.*','*'))) THEN RAISE EXCEPTION 'Current scoped purchasing capability required' USING ERRCODE='23514';END IF;
 IF capability='purchasing.manage' AND TG_OP!='UPDATE' THEN RAISE EXCEPTION 'Conversion only updates planning links' USING ERRCODE='23514';END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;
 IF TG_OP='INSERT' AND (NEW.created_by IS DISTINCT FROM actor OR NEW.po_id IS NOT NULL OR NEW.status IS DISTINCT FROM 'pending' OR NEW.done_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM ${q('suppliers')} WHERE id=NEW.supplier_id AND is_archived=0)) THEN RAISE EXCEPTION 'Invalid planning provenance' USING ERRCODE='23514';END IF;
 IF TG_OP='UPDATE' THEN
  old_v:=to_jsonb(OLD);
  IF (v-ARRAY['name','qty','est_cost','note','priority','status','po_id','done_at']) IS DISTINCT FROM (old_v-ARRAY['name','qty','est_cost','note','priority','status','po_id','done_at']) OR OLD.po_id IS NOT NULL AND NEW.po_id IS DISTINCT FROM OLD.po_id THEN RAISE EXCEPTION 'Planning identity immutable' USING ERRCODE='23514';END IF;
  IF capability='purchasing.manage' AND ((v-ARRAY['status','po_id','done_at']) IS DISTINCT FROM (old_v-ARRAY['status','po_id','done_at']) OR OLD.status NOT IN ('pending','ordered') OR OLD.po_id IS NOT NULL OR NEW.po_id IS NULL OR NEW.status IS DISTINCT FROM 'ordered' OR NEW.done_at IS NOT NULL) THEN RAISE EXCEPTION 'Invalid planning conversion' USING ERRCODE='23514';END IF;
  IF capability='suppliers.manage' AND NEW.po_id IS DISTINCT FROM OLD.po_id THEN RAISE EXCEPTION 'Purchase link requires conversion' USING ERRCODE='23514';END IF;
 END IF;
 IF COALESCE(length(btrim(NEW.name)),0) NOT BETWEEN 1 AND 160 OR length(NEW.note)>300 OR length(NEW.unit)>20 OR NEW.qty IS NULL OR NEW.qty<=0 OR NEW.qty>1000000 OR NEW.qty*1000000!=trunc(NEW.qty*1000000) OR NEW.est_cost IS NULL OR NEW.est_cost NOT BETWEEN 0 AND 9007199254740991 OR NEW.priority IS NULL OR NEW.priority NOT IN ('low','normal','urgent') OR NEW.status IS NULL OR NEW.status NOT IN ('pending','ordered','purchased','cancelled') OR (NEW.status IN ('purchased','cancelled')) IS DISTINCT FROM (NEW.done_at IS NOT NULL) THEN RAISE EXCEPTION 'Invalid purchase planning values' USING ERRCODE='23514';END IF;
 IF NEW.part_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.qty IS DISTINCT FROM OLD.qty) AND NOT EXISTS(SELECT 1 FROM ${q('parts')} p WHERE p.id=NEW.part_id AND p.is_active=1 AND NEW.qty*power(10::numeric,p.quantity_precision)=trunc(NEW.qty*power(10::numeric,p.quantity_precision))) THEN RAISE EXCEPTION 'Invalid part quantity precision' USING ERRCODE='23514';END IF;
 IF NEW.po_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('purchase_orders')} p WHERE p.id=NEW.po_id AND p.supplier_id=NEW.supplier_id AND p.branch_id=NEW.branch_id) THEN RAISE EXCEPTION 'Purchase link outside planning scope' USING ERRCODE='23514';END IF;
 RETURN NEW;END`;
 const audit=`BEGIN INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id,"before","after",branch_id) VALUES(NULLIF(current_setting('repaid.supplier_list_actor',true),'')::bigint,CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'DELETE' THEN 'delete' ELSE 'update' END,'supplier_purchase_item',CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END,CASE WHEN TG_OP='INSERT' THEN NULL ELSE to_jsonb(OLD)::text END,CASE WHEN TG_OP='DELETE' THEN NULL ELSE to_jsonb(NEW)::text END,CASE WHEN TG_OP='DELETE' THEN OLD.branch_id ELSE NEW.branch_id END);RETURN NULL;END`;
 return [
  `CREATE FUNCTION ${q('repaid_supplier_list_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $planning$${guard}$planning$`,
  `CREATE FUNCTION ${q('repaid_supplier_list_audit')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $planning$${audit}$planning$`,
  `DROP TRIGGER repaid_unported_write ON ${q('supplier_purchase_items')}`,
  `CREATE TRIGGER repaid_supplier_list_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q('supplier_purchase_items')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_supplier_list_guard')}()`,
  `CREATE TRIGGER repaid_supplier_list_truncate BEFORE TRUNCATE ON ${q('supplier_purchase_items')} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_supplier_list_guard')}()`,
  `CREATE TRIGGER repaid_supplier_list_audit AFTER INSERT OR UPDATE OR DELETE ON ${q('supplier_purchase_items')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_supplier_list_audit')}()`,
 ];
}

export async function verifyPostgresSupplierListGuards(db:PostgresDatabase,schema:string){
 const multiRoles=await postgresMultiRoleSchema(db,schema);
 const statements=postgresSupplierListStatements(schema);
 for(const [index,name]of ['repaid_supplier_list_guard','repaid_supplier_list_audit'].entries()){
  const result=await db.query(`SELECT p.prosrc,p.prosecdef,p.pronargs,p.proconfig,p.provolatile,p.prorettype::regtype::text result,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname=$2`,[schema,name]),row=result.rows[0];
  if(result.rowCount!==1||row.prosrc!==(multiRoles?postgresMultiRoleGuardBody(name,statements[index].split('$planning$')[1]):statements[index].split('$planning$')[1])||row.prosecdef||row.pronargs!==0||row.provolatile!=='v'||row.result!=='trigger'||row.lanname!=='plpgsql'||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Supplier planning function missing or altered');
 }
 const triggers=(await db.query(`SELECT t.tgname,t.tgtype,t.tgenabled,t.tgnargs,t.tgqual IS NOT NULL conditional,t.tgdeferrable,t.tginitdeferred,p.proname,nf.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname='supplier_purchase_items' AND NOT t.tgisinternal`,[schema])).rows;
 for(const [name,mask]of [['repaid_supplier_list_guard',31],['repaid_supplier_list_truncate',34],['repaid_supplier_list_audit',29]] as const){const row=triggers.find(r=>r.tgname===name);if(!row||row.tgtype!==mask||row.tgenabled!=='O'||row.tgnargs!==0||row.conditional||row.tgdeferrable||row.tginitdeferred||row.proname!==(name==='repaid_supplier_list_truncate'?'repaid_supplier_list_guard':name)||row.nspname!==schema)throw Error('Supplier planning trigger missing or altered');}
 if(triggers.some(row=>row.tgname==='repaid_unported_write'))throw Error('Supplier planning write fence remains');
 return {verified:true};
}
