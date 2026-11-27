import {postgresMultiRoleGuardBody,postgresMultiRoleSchema} from './pg-multi-role-guards';
import {createHash} from 'node:crypto';
import {postgresRelation} from './postgres-auth';
import {postgresInvoiceMetadataStatements} from './pg-invoice-metadata-migration';
import type {PostgresDatabase} from './postgres';

/** Defaults are frozen in M35. Personal denies always precede role or grants. */
export function postgresPosPermitSql(schema:string,actor:string,permission:'sales.create'|'sales.edit'|'payments.create'){
 const q=(name:string)=>postgresRelation(schema,name),keys=[permission,permission.split('.')[0]+'.*','*'].map(value=>"'"+value+"'").join(','),roles=permission==='payments.create'?"'owner','admin','manager','reception','accountant','sales'":"'owner','admin','manager','reception','sales'";
 return `EXISTS(SELECT 1 FROM ${q('users')} permitted WHERE permitted.id=${actor} AND permitted.is_active=1 AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} WHERE user_id=permitted.id AND effect='deny' AND perm IN (${keys})) AND (permitted.role IN (${roles}) OR EXISTS(SELECT 1 FROM ${q('user_permissions')} WHERE user_id=permitted.id AND effect='allow' AND perm IN (${keys}))))`;
}
/** Guest receipts use NULL party identity and exactly one actual POS sale.
 * They never create an anonymous customer, customer advance or second cash row. */
export function postgresPosFinancialGuardBody(schema:string){
 const q=(name:string)=>postgresRelation(schema,name),source=postgresInvoiceMetadataStatements(schema)[0].split('$invoice$')[1],needle="  ELSIF NEW.direction!='in' OR NEW.customer_id IS NULL";
 if(!source||!source.includes(needle))throw Error('Original invoice/receipt boundary changed');
 return source.replace(needle,()=>`  ELSIF NEW.sale_id IS NOT NULL AND NEW.customer_id IS NULL THEN
   SELECT * INTO parent FROM ${q('sales')} WHERE id=NEW.sale_id FOR UPDATE;
   IF parent.id IS NULL OR parent.native_transaction_id IS DISTINCT FROM pg_current_xact_id() OR parent.id IS DISTINCT FROM NULLIF(current_setting('repaid.pos_sale',true),'')::bigint OR parent.user_id IS DISTINCT FROM NEW.user_id OR parent.branch_id IS DISTINCT FROM NEW.branch_id OR parent.customer_id IS NOT NULL OR NEW.ticket_id IS NOT NULL OR NEW.supplier_id IS NOT NULL OR NEW.direction!='in' OR NEW.method NOT IN ('cash','card','transfer','other') OR NEW.amount IS DISTINCT FROM parent.total OR parent.total<=0 OR NOT ${postgresPosPermitSql(schema,'NEW.user_id','payments.create')} OR EXISTS(SELECT 1 FROM ${q('payments')} WHERE sale_id=parent.id) THEN RAISE EXCEPTION 'Guest receipt must match one current authorized POS settlement' USING ERRCODE='23514';END IF;
`+needle);
}
function definitions(schema:string){const q=(name:string)=>postgresRelation(schema,name),permit=(actor:string,permission:'sales.create'|'sales.edit'|'payments.create')=>postgresPosPermitSql(schema,actor,permission);return {
 repaid_pos_sale_guard:`DECLARE v_actor bigint;v_paid numeric;v_total numeric;v_status text;v_count bigint;BEGIN
 IF TG_OP NOT IN ('INSERT','UPDATE') THEN RAISE EXCEPTION 'Sale source history cannot be removed' USING ERRCODE='23514';END IF;
 IF TG_OP='INSERT' THEN
  v_actor:=NULLIF(current_setting('repaid.pos_actor',true),'')::bigint;
  IF NEW.native_transaction_id IS DISTINCT FROM pg_current_xact_id() OR NEW.user_id IS DISTINCT FROM v_actor OR NOT ${permit('v_actor','sales.create')} OR NOT ${permit('v_actor','payments.create')} OR NOT EXISTS(SELECT 1 FROM ${q('users')} u JOIN ${q('branches')} b ON b.id=NEW.branch_id AND b.is_active=1 WHERE u.id=v_actor AND (u.role IN ('owner','admin') OR u.branch_id=NEW.branch_id)) OR NEW.customer_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('customers')} c JOIN ${q('customer_branch_access')} a ON a.customer_id=c.id AND a.branch_id=NEW.branch_id WHERE c.id=NEW.customer_id AND c.is_archived=0) OR NEW.status IS DISTINCT FROM 'pending' OR NEW.paid IS DISTINCT FROM 0 OR NEW.subtotal IS NULL OR NEW.subtotal<0 OR NEW.subtotal>9007199254740991 OR NEW.discount IS NULL OR NEW.discount<0 OR NEW.discount>NEW.subtotal OR NEW.tax IS NULL OR NEW.tax<0 OR NEW.total IS DISTINCT FROM NEW.subtotal-NEW.discount+NEW.tax OR NEW.total>9007199254740991 OR NEW.discount>0 AND NOT ${permit('v_actor','sales.edit')} THEN RAISE EXCEPTION 'Authorized exact POS sale source required' USING ERRCODE='23514';END IF;
 ELSE
  IF (to_jsonb(NEW)-ARRAY['paid','status']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['paid','status']) OR OLD.status='cancelled' AND NEW.status IS DISTINCT FROM 'cancelled' OR OLD.status<>'cancelled' AND NEW.status='cancelled' THEN RAISE EXCEPTION 'Sale identity, price, party and original source are immutable' USING ERRCODE='23514';END IF;
  SELECT count(*) INTO v_count FROM ${q('invoices')} WHERE sale_id=OLD.id AND status NOT IN ('draft','cancelled');IF v_count>1 THEN RAISE EXCEPTION 'Ambiguous original sale invoices require reconciliation' USING ERRCODE='23514';END IF;
  IF v_count=1 THEN SELECT paid,total INTO v_paid,v_total FROM ${q('effective_invoices')} WHERE sale_id=OLD.id AND status NOT IN ('draft','cancelled');ELSE SELECT COALESCE(sum(amount-refunded),0) INTO v_paid FROM ${q('installment_receipt_funds')} WHERE sale_id=OLD.id AND direction='in' AND settled;v_total:=OLD.total;END IF;
  v_status:=CASE WHEN OLD.status='cancelled' THEN 'cancelled' WHEN v_paid>=v_total THEN 'completed' ELSE 'credit' END;
  IF NEW.paid IS DISTINCT FROM v_paid OR NEW.status IS DISTINCT FROM v_status THEN RAISE EXCEPTION 'Sale paid state must follow actual settled source receipts and refunds' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;END`,
 repaid_pos_item_guard:`DECLARE s record;p record;v_actor bigint;BEGIN
 IF TG_OP!='INSERT' THEN RAISE EXCEPTION 'POS lines retain immutable original prices and quantities' USING ERRCODE='23514';END IF;
 SELECT * INTO s FROM ${q('sales')} WHERE id=NEW.sale_id;v_actor:=NULLIF(current_setting('repaid.pos_actor',true),'')::bigint;
 IF s.id IS NULL OR s.native_transaction_id IS DISTINCT FROM pg_current_xact_id() OR NEW.native_transaction_id IS DISTINCT FROM pg_current_xact_id() OR s.user_id IS DISTINCT FROM v_actor OR s.id IS DISTINCT FROM NULLIF(current_setting('repaid.pos_sale',true),'')::bigint OR s.status<>'pending' OR NEW.kind NOT IN ('part','service','labor') OR COALESCE(length(btrim(NEW.name)),0) NOT BETWEEN 1 AND 200 OR NEW.qty IS NULL OR NEW.qty<=0 OR NEW.qty>1000000 OR NEW.qty<>trunc(NEW.qty::numeric,6) OR NEW.unit_price IS NULL OR NEW.unit_price<0 OR NEW.cost IS NULL OR NEW.cost<0 OR NEW.cost>9007199254740991 OR NEW.total IS DISTINCT FROM round(NEW.qty::numeric*NEW.unit_price) OR NEW.total>9007199254740991 THEN RAISE EXCEPTION 'Exact current POS source line required' USING ERRCODE='23514';END IF;
 IF NEW.kind='part' THEN
  SELECT * INTO p FROM ${q('parts')} WHERE id=NEW.ref_id AND is_active=1;
  IF p.id IS NULL OR NEW.name IS DISTINCT FROM p.name OR NEW.cost IS DISTINCT FROM COALESCE(p.avg_cost,p.purchase_price,0) OR NEW.qty::numeric*power(10::numeric,p.quantity_precision)<>trunc(NEW.qty::numeric*power(10::numeric,p.quantity_precision)) OR NEW.unit_price IS DISTINCT FROM p.price AND NOT ${permit('v_actor','sales.edit')} THEN RAISE EXCEPTION 'POS part must retain current catalog identity and authorized price' USING ERRCODE='23514';END IF;
 ELSIF NEW.kind='service' AND NEW.ref_id IS NOT NULL THEN
  SELECT * INTO p FROM ${q('services')} WHERE id=NEW.ref_id AND is_active=1;
  IF p.id IS NULL OR NEW.name IS DISTINCT FROM p.name OR NEW.cost<>0 OR NEW.unit_price IS DISTINCT FROM p.price AND NOT ${permit('v_actor','sales.edit')} THEN RAISE EXCEPTION 'POS service must retain its authorized catalog source' USING ERRCODE='23514';END IF;
 ELSIF NEW.cost<>0 OR NEW.ref_id IS NOT NULL THEN RAISE EXCEPTION 'Manual POS labor has no invented acquisition cost or reference' USING ERRCODE='23514';END IF;RETURN NEW;END`,
 repaid_pos_stock_guard:`DECLARE s record;i record;BEGIN
 IF NEW.ref_type IS DISTINCT FROM 'sale' THEN IF NEW.native_pos_transaction_id IS NOT NULL THEN RAISE EXCEPTION 'POS evidence cannot label another stock source' USING ERRCODE='23514';END IF;RETURN NEW;END IF;
 SELECT * INTO s FROM ${q('sales')} WHERE id=NEW.ref_id;SELECT * INTO i FROM ${q('sale_items')} WHERE id=NEW.source_line_id;
 IF s.id IS NULL OR i.id IS NULL OR s.native_transaction_id IS DISTINCT FROM pg_current_xact_id() OR i.native_transaction_id IS DISTINCT FROM pg_current_xact_id() OR i.sale_id IS DISTINCT FROM s.id OR i.kind<>'part' OR NEW.part_id IS DISTINCT FROM i.ref_id OR NEW.branch_id IS DISTINCT FROM s.branch_id OR NEW.user_id IS DISTINCT FROM s.user_id OR NEW.type<>'sale' OR NEW.qty::numeric IS DISTINCT FROM -i.qty::numeric OR NEW.unit_cost IS DISTINCT FROM i.cost THEN RAISE EXCEPTION 'Physical POS issue must match its actual current sale line' USING ERRCODE='23514';END IF;
 NEW.native_pos_transaction_id:=pg_current_xact_id();RETURN NEW;END`,
 repaid_pos_sale_commit:`DECLARE s record;v_count bigint;v_gross numeric;v_paid numeric;BEGIN
 SELECT * INTO s FROM ${q('sales')} WHERE id=NEW.id;SELECT count(*),COALESCE(sum(total),0) INTO v_count,v_gross FROM ${q('sale_items')} WHERE sale_id=s.id;
 IF s.native_transaction_id IS DISTINCT FROM pg_current_xact_id() OR s.status IS DISTINCT FROM 'completed' OR s.paid IS DISTINCT FROM s.total OR v_count NOT BETWEEN 1 AND 200 OR v_gross IS DISTINCT FROM s.subtotal OR NOT EXISTS(SELECT 1 FROM ${q('accounting_events')} WHERE source_type='sale' AND source_id=s.id::text AND event_type='sale' AND branch_id=s.branch_id) OR NOT EXISTS(SELECT 1 FROM ${q('audit_logs')} a WHERE entity='sale' AND entity_id=s.id AND action='create' AND user_id=s.user_id AND branch_id=s.branch_id AND a."after"::jsonb->>'total'=s.total::text) OR NOT EXISTS(SELECT 1 FROM ${q('operation_receipts')} WHERE operation='pos_sale' AND actor_id=s.user_id AND branch_id=s.branch_id AND result_json::jsonb->>'id'=s.id::text AND result_json::jsonb->>'number'=s.number AND result_json::jsonb->>'total'=s.total::text) THEN RAISE EXCEPTION 'Atomic POS source, immutable lines, audit and durable receipt required' USING ERRCODE='23514';END IF;
 SELECT count(*),COALESCE(sum(amount),0) INTO v_count,v_paid FROM ${q('payments')} WHERE sale_id=s.id;
 IF v_count<>(CASE WHEN s.total>0 THEN 1 ELSE 0 END) OR v_paid IS DISTINCT FROM s.total OR EXISTS(SELECT 1 FROM ${q('payments')} WHERE sale_id=s.id AND (customer_id IS DISTINCT FROM s.customer_id OR branch_id IS DISTINCT FROM s.branch_id OR user_id IS DISTINCT FROM s.user_id OR direction<>'in' OR method NOT IN ('cash','card','transfer','other') OR invoice_id IS NOT NULL OR ticket_id IS NOT NULL OR supplier_id IS NOT NULL)) THEN RAISE EXCEPTION 'One actual POS receipt is required without a fabricated customer or duplicate cash' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM ${q('sale_items')} i WHERE i.sale_id=s.id AND i.kind='part' AND (SELECT count(*) FROM ${q('inventory_movements')} m WHERE m.ref_type='sale' AND m.ref_id=s.id AND m.source_line_id=i.id AND m.part_id=i.ref_id AND m.branch_id=s.branch_id AND m.type='sale' AND m.qty::numeric=-i.qty::numeric AND m.native_pos_transaction_id=pg_current_xact_id())<>1) THEN RAISE EXCEPTION 'Every POS part requires exactly one matching physical issue' USING ERRCODE='23514';END IF;RETURN NULL;END`,
 repaid_customer_finance_guard:postgresPosFinancialGuardBody(schema),
};}
export function postgresSalesStatements(schema:string){const q=(name:string)=>postgresRelation(schema,name),defs=definitions(schema);return [
 `ALTER TABLE ${q('sales')} ADD COLUMN native_transaction_id xid8`,
 `ALTER TABLE ${q('sale_items')} ADD COLUMN native_transaction_id xid8`,
 `ALTER TABLE ${q('inventory_movements')} ADD COLUMN native_pos_transaction_id xid8`,
 `CREATE UNIQUE INDEX pg_pos_issue_identity ON ${q('inventory_movements')}(ref_id,source_line_id,part_id,location_id,type) WHERE native_pos_transaction_id IS NOT NULL`,
 ...Object.entries(defs).map(([name,body])=>`CREATE OR REPLACE FUNCTION ${q(name)}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $pos$${body}$pos$`),
 `COMMENT ON FUNCTION ${q('repaid_customer_finance_guard')}() IS '${createHash('sha256').update(defs.repaid_customer_finance_guard).digest('hex')}'`,
 ...['sales','sale_items'].map(table=>`DROP TRIGGER repaid_unported_write ON ${q(table)}`),
 `CREATE TRIGGER repaid_pos_sale_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q('sales')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_pos_sale_guard')}()`,
 `CREATE TRIGGER repaid_pos_sale_truncate BEFORE TRUNCATE ON ${q('sales')} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_pos_sale_guard')}()`,
 `CREATE TRIGGER repaid_pos_item_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q('sale_items')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_pos_item_guard')}()`,
 `CREATE TRIGGER repaid_pos_item_truncate BEFORE TRUNCATE ON ${q('sale_items')} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_pos_item_guard')}()`,
 `CREATE TRIGGER repaid_pos_stock_guard BEFORE INSERT ON ${q('inventory_movements')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_pos_stock_guard')}()`,
 `CREATE CONSTRAINT TRIGGER repaid_pos_sale_commit AFTER INSERT ON ${q('sales')} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${q('repaid_pos_sale_commit')}()`,
 ];}
export async function verifyPostgresSalesGuards(db:PostgresDatabase,schema:string){
 const multiRoles=await postgresMultiRoleSchema(db,schema);
 const defs=definitions(schema),rows=(await db.query(`SELECT p.proname,p.prosrc,p.prosecdef,p.pronargs,p.provolatile,p.proconfig,p.prorettype::regtype::text result,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname=ANY($2::text[])`,[schema,Object.keys(defs)])).rows;
 for(const [name,body]of Object.entries(defs)){const row=rows.find(row=>row.proname===name);if(!row||row.prosrc!==(multiRoles?postgresMultiRoleGuardBody(name,body):body)||row.prosecdef||row.pronargs!==0||row.provolatile!=='v'||row.result!=='trigger'||row.lanname!=='plpgsql'||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Native POS source function missing or changed: '+name);}if(rows.length!==Object.keys(defs).length)throw Error('Unexpected POS source overloads');
 const triggers=(await db.query(`SELECT t.tgname,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgnargs,t.tgattr::text attributes,t.tgqual IS NOT NULL conditional,c.relname,p.proname,pn.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname IN ('sales','sale_items','inventory_movements') AND NOT t.tgisinternal`,[schema])).rows;
 const expected:[string,string,number,boolean,string][]=[['sales','sale_guard',31,false,'sale_guard'],['sales','sale_truncate',34,false,'sale_guard'],['sales','sale_commit',5,true,'sale_commit'],['sale_items','item_guard',31,false,'item_guard'],['sale_items','item_truncate',34,false,'item_guard'],['inventory_movements','stock_guard',7,false,'stock_guard']];
 for(const [table,suffix,mask,deferred,fn]of expected){const name='repaid_pos_'+suffix,row=triggers.find(row=>row.relname===table&&row.tgname===name);if(!row||row.tgtype!==mask||row.tgenabled!=='O'||row.tgdeferrable!==deferred||row.tginitdeferred!==deferred||row.tgnargs!==0||row.attributes!==''||row.conditional||row.proname!=='repaid_pos_'+fn||row.nspname!==schema)throw Error('Native POS source trigger missing or changed: '+name);}
 if(triggers.some(row=>['sales','sale_items'].includes(String(row.relname))&&row.tgname==='repaid_unported_write'))throw Error('Native POS sources remain fenced');return {verified:true};
}
