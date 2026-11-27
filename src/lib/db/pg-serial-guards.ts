import {postgresMultiRoleGuardBody,postgresMultiRoleSchema} from './pg-multi-role-guards';
import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

export function postgresSerialStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name),guard=`DECLARE actor bigint;branch bigint;available numeric;assigned bigint;BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'Serial provenance cannot be removed' USING ERRCODE='23514';END IF;
 SELECT branch_id INTO branch FROM ${q('inventory_locations')} WHERE id=NEW.location_id;
 actor:=NULLIF(current_setting('repaid.serial_actor',true),'')::bigint;
 IF branch IS NULL OR actor IS NULL OR NOT EXISTS(SELECT 1 FROM ${q('users')} u JOIN ${q('branches')} b ON b.id=branch WHERE u.id=actor AND u.is_active=1 AND b.is_active=1 AND (u.role IN ('owner','admin') OR u.branch_id=branch) AND (u.role IN ('owner','admin','manager','inventory') OR EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='allow' AND p.perm IN ('inventory.edit','inventory.*','*'))) AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='deny' AND p.perm IN ('inventory.edit','inventory.*','*'))) THEN RAISE EXCEPTION 'Current scoped inventory editor required' USING ERRCODE='23514';END IF;
 IF COALESCE(length(btrim(NEW.serial)),0) NOT BETWEEN 1 AND 200 OR length(NEW.imei)>200 OR length(NEW.batch)>200 OR NEW.cost<0 OR NEW.cost>9007199254740991 THEN RAISE EXCEPTION 'Invalid serial metadata' USING ERRCODE='23514';END IF;
 IF (NEW.purchase_date IS NOT NULL AND CASE WHEN pg_input_is_valid(NEW.purchase_date,'date') THEN to_char(NEW.purchase_date::date,'YYYY-MM-DD') IS DISTINCT FROM NEW.purchase_date ELSE TRUE END) OR (NEW.warranty_until IS NOT NULL AND CASE WHEN pg_input_is_valid(NEW.warranty_until,'date') THEN to_char(NEW.warranty_until::date,'YYYY-MM-DD') IS DISTINCT FROM NEW.warranty_until ELSE TRUE END) THEN RAISE EXCEPTION 'Invalid serial date' USING ERRCODE='23514';END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status IS DISTINCT FROM 'in_stock' OR NEW.sale_id IS NOT NULL OR NEW.ticket_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM ${q('parts')} p WHERE p.id=NEW.part_id AND p.is_active=1) OR NEW.supplier_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('suppliers')} WHERE id=NEW.supplier_id) THEN RAISE EXCEPTION 'New serial requires valid stock metadata' USING ERRCODE='23514';END IF;
  RETURN NEW;
 END IF;
 IF (to_jsonb(NEW)-ARRAY['status','sale_id']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','sale_id']) OR OLD.status IS DISTINCT FROM 'in_stock' OR OLD.sale_id IS NOT NULL OR NEW.status IS DISTINCT FROM 'sold' OR NEW.sale_id IS NULL THEN RAISE EXCEPTION 'Serial transition requires its original sale' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtext('${schema}'),hashtext('serial-sale:'||NEW.sale_id||':'||NEW.part_id||':'||NEW.location_id));
 IF NOT EXISTS(SELECT 1 FROM ${q('sales')} s WHERE s.id=NEW.sale_id AND s.branch_id=branch AND s.status IN ('completed','credit')) THEN RAISE EXCEPTION 'Serial sale source scope invalid' USING ERRCODE='23514';END IF;
 SELECT COALESCE(SUM(-qty),0) INTO available FROM ${q('inventory_movements')} WHERE ref_type='sale' AND ref_id=NEW.sale_id AND part_id=NEW.part_id AND location_id=NEW.location_id AND type='sale' AND qty<0;
 SELECT count(*) INTO assigned FROM ${q('serialized_parts')} WHERE sale_id=NEW.sale_id AND part_id=NEW.part_id AND location_id=NEW.location_id;
 IF available<assigned+1 THEN RAISE EXCEPTION 'Serial assignment exceeds actual physical sale quantity' USING ERRCODE='23514';END IF;
 RETURN NEW;END`,audit=`BEGIN INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id,"before","after",branch_id) SELECT NULLIF(current_setting('repaid.serial_actor',true),'')::bigint,CASE WHEN TG_OP='INSERT' THEN 'create' ELSE 'edit' END,'serialized_part',NEW.id,CASE WHEN TG_OP='INSERT' THEN NULL ELSE to_jsonb(OLD)::text END,to_jsonb(NEW)::text,l.branch_id FROM ${q('inventory_locations')} l WHERE l.id=NEW.location_id;RETURN NULL;END`;
 return [
  `CREATE FUNCTION ${q('repaid_serial_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $serial$${guard}$serial$`,
  `CREATE FUNCTION ${q('repaid_serial_audit')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $serial$${audit}$serial$`,
  `DROP TRIGGER repaid_unported_write ON ${q('serialized_parts')}`,
  `CREATE TRIGGER repaid_serial_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q('serialized_parts')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_serial_guard')}()`,
  `CREATE TRIGGER repaid_serial_truncate BEFORE TRUNCATE ON ${q('serialized_parts')} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_serial_guard')}()`,
  `CREATE TRIGGER repaid_serial_audit AFTER INSERT OR UPDATE ON ${q('serialized_parts')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_serial_audit')}()`,
  `CREATE INDEX repaid_serial_sale_capacity ON ${q('serialized_parts')}(sale_id,part_id,location_id)`,
 ];
}
export async function verifyPostgresSerialGuards(db:PostgresDatabase,schema:string){
 const multiRoles=await postgresMultiRoleSchema(db,schema);
 const statements=postgresSerialStatements(schema);
 for(const [index,name]of ['repaid_serial_guard','repaid_serial_audit'].entries()){
  const result=await db.query(`SELECT p.prosrc,p.prosecdef,p.pronargs,p.proconfig,p.provolatile,p.prorettype::regtype::text result,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname=$2`,[schema,name]),row=result.rows[0];
  if(result.rowCount!==1||row.prosrc!==(multiRoles?postgresMultiRoleGuardBody(name,statements[index].split('$serial$')[1]):statements[index].split('$serial$')[1])||row.prosecdef||row.pronargs!==0||row.provolatile!=='v'||row.result!=='trigger'||row.lanname!=='plpgsql'||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Serial provenance function missing or altered');
 }
 const triggers=(await db.query(`SELECT t.tgname,t.tgtype,t.tgenabled,t.tgnargs,t.tgqual IS NOT NULL conditional,t.tgdeferrable,t.tginitdeferred,p.proname,nf.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname='serialized_parts' AND NOT t.tgisinternal`,[schema])).rows;
 for(const [name,mask]of [['repaid_serial_guard',31],['repaid_serial_truncate',34],['repaid_serial_audit',21]] as const){const row=triggers.find(r=>r.tgname===name);if(!row||row.tgtype!==mask||row.tgenabled!=='O'||row.tgnargs!==0||row.conditional||row.tgdeferrable||row.tginitdeferred||row.proname!==(name==='repaid_serial_truncate'?'repaid_serial_guard':name)||row.nspname!==schema)throw Error('Serial provenance trigger missing or altered');}
 if(triggers.some(row=>row.tgname==='repaid_unported_write'))throw Error('Serial provenance write fence remains');return {verified:true};
}
