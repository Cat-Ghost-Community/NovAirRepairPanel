import {postgresMultiRoleGuardBody,postgresMultiRoleSchema} from './pg-multi-role-guards';
import {createHash} from 'node:crypto';
import {postgresCustomerFinanceOriginalGuardBody} from './postgres-customer-finance-guards';
import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

function body(schema:string){
 const original=postgresCustomerFinanceOriginalGuardBody(schema),q=(name:string)=>postgresRelation(schema,name),needle="to_jsonb(NEW)-ARRAY['paid','status','cancelled_at','cancel_reason']",before="to_jsonb(OLD)-ARRAY['paid','status','cancelled_at','cancel_reason']";
 if(!original.includes(needle)||!original.includes(before))throw Error('Original financial guard contract changed');
 return original.replace(needle,needle.replace("'cancel_reason']","'cancel_reason','due_date']")).replace(before,before.replace("'cancel_reason']","'cancel_reason','due_date']")).replace(" IF TG_TABLE_NAME='invoices' THEN",` IF TG_TABLE_NAME='invoices' THEN
  IF TG_OP='UPDATE' AND NEW.due_date IS DISTINCT FROM OLD.due_date THEN
   IF COALESCE(current_setting('repaid.invoice_metadata_permission',true),'') NOT IN ('invoices.edit','invoices.create') OR OLD.status!='draft' AND current_setting('repaid.invoice_metadata_permission',true)!='invoices.edit' OR NOT EXISTS(SELECT 1 FROM ${q('users')} u WHERE u.id=NULLIF(current_setting('repaid.invoice_metadata_actor',true),'')::bigint AND u.is_active=1 AND (u.role IN ('owner','admin') OR u.branch_id=NEW.branch_id) AND EXISTS(SELECT 1 FROM ${q('branches')} b WHERE b.id=NEW.branch_id AND b.is_active=1) AND (u.role IN ('owner','admin','manager','accountant') OR OLD.status='draft' AND current_setting('repaid.invoice_metadata_permission',true)='invoices.create' AND u.role IN ('reception','sales') OR EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='allow' AND p.perm IN (current_setting('repaid.invoice_metadata_permission',true),'invoices.*','*'))) AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='deny' AND p.perm IN (current_setting('repaid.invoice_metadata_permission',true),'invoices.*','*'))) THEN RAISE EXCEPTION 'Authorized due-date editor required' USING ERRCODE='23514';END IF;
   IF NEW.due_date IS NULL OR length(NEW.due_date)!=10 OR (CASE WHEN pg_input_is_valid(NEW.due_date,'date') THEN to_char(NEW.due_date::date,'YYYY-MM-DD')!=NEW.due_date ELSE TRUE END) THEN RAISE EXCEPTION 'Valid invoice due date required' USING ERRCODE='23514';END IF;
  END IF;`);
}
export function postgresInvoiceMetadataStatements(schema:string){const source=body(schema),q=postgresRelation(schema,'repaid_customer_finance_guard');return [`CREATE OR REPLACE FUNCTION ${q}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $invoice$${source}$invoice$`,`COMMENT ON FUNCTION ${q}() IS '${createHash('sha256').update(source).digest('hex')}'`];}
export async function verifyPostgresInvoiceMetadataGuard(db:PostgresDatabase,schema:string){
 const result=await db.query(`SELECT p.prosrc,p.prosecdef,p.pronargs,p.proconfig,p.provolatile,p.prorettype::regtype::text result,l.lanname,obj_description(p.oid,'pg_proc') evidence FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname='repaid_customer_finance_guard'`,[schema]),row=result.rows[0];let source=body(schema);
 if((await db.query(`SELECT 1 FROM ${postgresRelation(schema,'_repaid_migrations')} WHERE version>=35`)).rowCount)source=(await import('./pg-sales-guards')).postgresPosFinancialGuardBody(schema);
 if(result.rowCount!==1||row.prosrc!==(await postgresMultiRoleSchema(db,schema)?postgresMultiRoleGuardBody('repaid_customer_finance_guard',source):source)||row.prosecdef||row.pronargs!==0||row.provolatile!=='v'||row.result!=='trigger'||row.lanname!=='plpgsql'||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog'])||row.evidence!==createHash('sha256').update(source).digest('hex'))throw Error('Invoice due-date guard missing or altered');
 return {verified:true};
}
