import {postgresRelation} from './postgres-auth';
import {managedQuoteMatchesSql} from './pg-managed-repair-policy';
import type {PostgresDatabase} from './postgres';

/** M33 adds a second, independent constraint. Historical non-managed invoice
 * lines and the original financial guards retain their existing contracts. */
function body(schema:string){const q=(name:string)=>postgresRelation(schema,name);return `DECLARE v_invoice bigint;i record;t record;c record;e record;actual jsonb;expected jsonb;BEGIN
 IF TG_TABLE_NAME='invoices' THEN v_invoice:=NEW.id;ELSE IF TG_OP='DELETE' THEN v_invoice:=OLD.invoice_id;ELSE v_invoice:=NEW.invoice_id;END IF;END IF;
 SELECT * INTO i FROM ${q('invoices')} WHERE id=v_invoice;
 IF i.id IS NULL OR i.type IS DISTINCT FROM 'repair' OR i.status='cancelled' THEN RETURN NULL;END IF;
 SELECT * INTO c FROM ${q('managed_repair_cases')} WHERE ticket_id=i.ticket_id;IF c.ticket_id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO t FROM ${q('repair_tickets')} WHERE id=i.ticket_id FOR UPDATE;
 SELECT * INTO e FROM ${q('estimates')} WHERE id=c.estimate_id;
 IF c.stage IS DISTINCT FROM 'reception' OR c.internal_approved_by IS NULL OR NOT (${managedQuoteMatchesSql(schema,'c.estimate_hash','c.estimate_id','t.id')}) OR e.status IS DISTINCT FROM 'approved' OR e.approved_at IS NULL OR e.signature_data IS NULL OR i.customer_id IS DISTINCT FROM t.customer_id OR i.branch_id IS DISTINCT FROM t.branch_id OR i.subtotal IS DISTINCT FROM e.subtotal OR i.discount IS DISTINCT FROM e.discount OR i.tax IS DISTINCT FROM e.tax OR i.total IS DISTINCT FROM e.total OR EXISTS(SELECT 1 FROM ${q('ticket_items')} WHERE ticket_id=t.id AND consumed IS DISTINCT FROM 1) THEN RAISE EXCEPTION 'Completed managed repair and unchanged customer-approved invoice required' USING ERRCODE='23514';END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',kind,'ref_id',ref_id,'name',name,'qty',qty::numeric,'unit_price',unit_price,'cost',cost,'discount',line_discount,'total',total) ORDER BY sort,id),'[]'::jsonb) INTO actual FROM ${q('invoice_items')} WHERE invoice_id=i.id;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',kind,'ref_id',ref_id,'name',name,'qty',qty,'unit_price',unit_price,'cost',cost,'discount',0,'total',round(qty*unit_price)) ORDER BY ordinal),'[]'::jsonb) INTO expected FROM (
  SELECT row_number() OVER(ORDER BY id) ordinal,kind,ref_id,name,qty::numeric qty,unit_price,cost FROM ${q('ticket_items')} WHERE ticket_id=t.id
  UNION ALL SELECT 2147483647::bigint,'fee',NULL,'هزینه عیب‌یابی',1::numeric,t.diagnostic_fee,0 WHERE t.diagnostic_fee>0
 ) source_lines;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Invoice lines must retain actual completed repair and diagnostic fee' USING ERRCODE='23514';END IF;RETURN NULL;END`;}
export function postgresRepairBillingStatements(schema:string){const q=(name:string)=>postgresRelation(schema,name);return [
 `CREATE FUNCTION ${q('repaid_repair_billing_commit')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $billing$${body(schema)}$billing$`,
 ...['invoices','invoice_items'].map(table=>`CREATE CONSTRAINT TRIGGER repaid_repair_billing_commit AFTER INSERT OR UPDATE${table==='invoice_items'?' OR DELETE':''} ON ${q(table)} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${q('repaid_repair_billing_commit')}()`),
 ];}
export async function verifyPostgresRepairBillingGuards(db:PostgresDatabase,schema:string){
 const rows=(await db.query(`SELECT p.prosrc,p.prosecdef,p.pronargs,p.provolatile,p.proconfig,p.prorettype::regtype::text result,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname='repaid_repair_billing_commit'`,[schema])).rows,row=rows[0];
 if(rows.length!==1||row.prosrc!==body(schema)||row.prosecdef||row.pronargs!==0||row.provolatile!=='v'||row.result!=='trigger'||row.lanname!=='plpgsql'||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Native repair billing source constraint missing or changed');
 const triggers=(await db.query(`SELECT c.relname,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgnargs,t.tgattr::text attributes,t.tgqual IS NOT NULL conditional,p.proname,pn.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace WHERE n.nspname=$1 AND t.tgname='repaid_repair_billing_commit' AND NOT t.tgisinternal`,[schema])).rows;
 for(const table of ['invoices','invoice_items']){const trigger=triggers.find(row=>row.relname===table);if(!trigger||trigger.tgtype!==(table==='invoices'?21:29)||trigger.tgenabled!=='O'||!trigger.tgdeferrable||!trigger.tginitdeferred||trigger.tgnargs!==0||trigger.attributes!==''||trigger.conditional||trigger.proname!=='repaid_repair_billing_commit'||trigger.nspname!==schema)throw Error('Native repair billing source trigger missing or changed');}if(triggers.length!==2)throw Error('Unexpected repair billing source triggers');return {verified:true};
}
