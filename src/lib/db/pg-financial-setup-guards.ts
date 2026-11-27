import {postgresMultiRoleGuardBody,postgresMultiRoleSchema} from './pg-multi-role-guards';
import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';
import {postgresCustomerFinanceSourceGuardBody} from './postgres-customer-finance-guards';
const additionalSources=['parts','inventory_locations','credit_notes','customer_credit_operations','commission_corrections','business_returns','business_return_lines','return_settlements','commission_approvals'];

function definitions(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 const authority=`EXISTS(SELECT 1 FROM ${q('users')} u WHERE u.id=actor AND u.is_active=1 AND u.role IN ('owner','admin') AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='deny' AND p.perm IN ('finance.manage','finance.*','*')))`;
 // Frozen M41 defaults; future role changes require a forward guard migration.
 const proposingRoles="'owner','admin','accountant'";
 const proposer=`EXISTS(SELECT 1 FROM ${q('users')} u WHERE u.id=actor AND u.is_active=1 AND u.branch_id=NEW.branch_id AND (u.role IN (${proposingRoles}) OR EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='allow' AND p.perm IN ('finance.manage','finance.*','*'))) AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='deny' AND p.perm IN ('finance.manage','finance.*','*')))`;
 const trial=`EXISTS(SELECT 1 FROM ${q('pg_deployment_states')} s WHERE s.id=(SELECT max(id) FROM ${q('pg_deployment_states')}) AND s.mode='quarantined' AND s.database_name=current_database() AND current_database() ~ '^repaid_opening_[a-f0-9]{24}$' AND s.source_sha256=current_setting('repaid.setup_trial',true))`;
 const guard=`DECLARE actor bigint:=NULLIF(current_setting('repaid.setup_actor',true),'')::bigint; old_data jsonb; new_data jsonb; proof jsonb; binding record; trial boolean:=${trial}; BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'Financial setup evidence is immutable' USING ERRCODE='23514';END IF;
 IF NOT ${authority} THEN
  IF TG_OP='INSERT' AND TG_TABLE_NAME='financial_corrections' AND ${proposer} THEN NULL;ELSE RAISE EXCEPTION 'Financial setup requires current senior financial authority' USING ERRCODE='23514';END IF;
 END IF;
 IF TG_TABLE_NAME='accounting_opening_event_links' THEN
  IF TG_OP<>'INSERT' OR NOT EXISTS(SELECT 1 FROM ${q('accounting_events')} e JOIN ${q('accounting_opening_documents')} d ON d.branch_id=e.branch_id WHERE e.id=NEW.event_id AND d.id=NEW.opening_id AND d.status='posted') THEN RAISE EXCEPTION 'Opening source link requires its actual posted branch opening' USING ERRCODE='23514';END IF;RETURN NEW;
 END IF;
 new_data:=to_jsonb(NEW);
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'proposed' OR NEW.proposed_by IS DISTINCT FROM actor OR NEW.approved_by IS NOT NULL OR NEW.backup_path IS NOT NULL OR NEW.rehearsal_json IS NOT NULL OR COALESCE(new_data->>'backup_hash',new_data->>'backup_sha256') IS NOT NULL OR new_data->>'journal_id' IS NOT NULL OR new_data->>'applied_at' IS NOT NULL THEN RAISE EXCEPTION 'Financial setup must start as an unapproved proposal' USING ERRCODE='23514';END IF;
  IF TG_TABLE_NAME='accounting_opening_documents' THEN IF (NEW.source_hash !~ '^[a-f0-9]{64}$' OR NEW.document_hash !~ '^[a-f0-9]{64}$' OR jsonb_typeof(NEW.lines_json::jsonb)<>'array' OR jsonb_typeof(NEW.controls_json::jsonb)<>'array' OR jsonb_typeof(NEW.evidence_json::jsonb)<>'array' OR NOT ${q('repaid_iso_date')}(NEW.cutover_date)) THEN RAISE EXCEPTION 'Opening source evidence is invalid' USING ERRCODE='23514';END IF;END IF;
  IF TG_TABLE_NAME='financial_corrections' THEN IF (NEW.evidence_hash IS DISTINCT FROM encode(sha256(convert_to(NEW.evidence_json,'UTF8')),'hex') OR NOT EXISTS(SELECT 1 FROM ${q('invoices')} WHERE id=NEW.invoice_id AND branch_id=NEW.branch_id)) THEN RAISE EXCEPTION 'Correction evidence does not match its original branch invoice' USING ERRCODE='23514';END IF;END IF;
 ELSE
  old_data:=to_jsonb(OLD);
  IF new_data-ARRAY['status','approved_by','backup_path','backup_hash','backup_sha256','rehearsal_json','journal_id','applied_at'] IS DISTINCT FROM old_data-ARRAY['status','approved_by','backup_path','backup_hash','backup_sha256','rehearsal_json','journal_id','applied_at'] THEN RAISE EXCEPTION 'Original financial proposal is immutable' USING ERRCODE='23514';END IF;
  IF OLD.status='proposed' AND NEW.status IN ('approved','rejected') THEN
   IF NEW.approved_by IS DISTINCT FROM actor OR actor=OLD.proposed_by OR new_data-ARRAY['status','approved_by'] IS DISTINCT FROM old_data-ARRAY['status','approved_by'] THEN RAISE EXCEPTION 'Distinct independent approval required' USING ERRCODE='23514';END IF;
  ELSIF OLD.status IN ('approved','rehearsed') AND NEW.status='rejected' THEN
   IF actor=OLD.proposed_by OR new_data-'status' IS DISTINCT FROM old_data-'status' THEN RAISE EXCEPTION 'Rejecting approved setup must preserve original approval and require independent authority' USING ERRCODE='23514';END IF;
  ELSIF OLD.status='approved' AND NEW.status='rehearsed' THEN
   IF NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.rehearsal_json IS NULL THEN RAISE EXCEPTION 'Unchanged independent approval and actual restore trial required' USING ERRCODE='23514';END IF;
   proof:=NEW.rehearsal_json::jsonb;
   IF NOT trial THEN
    SELECT b.*,j.state,j.result_json INTO binding FROM ${q('pg_financial_rehearsals')} b JOIN ${q('pg_recovery_jobs')} j ON j.id=b.job_id WHERE b.job_id=(proof->>'job_id')::bigint AND b.subject_kind=CASE TG_TABLE_NAME WHEN 'accounting_opening_documents' THEN 'opening' ELSE 'correction' END AND b.subject_id=NEW.id;
    IF binding.job_id IS NULL OR binding.state<>'completed' OR binding.result_json::jsonb->>'financial_trial' IS DISTINCT FROM 'true' OR binding.document_hash IS DISTINCT FROM COALESCE(new_data->>'document_hash',new_data->>'evidence_hash') OR binding.result_json::jsonb->>'document_hash' IS DISTINCT FROM binding.document_hash OR binding.result_json::jsonb->>'source_hash' IS DISTINCT FROM binding.source_hash OR binding.result_json::jsonb->>'dump_sha256' IS DISTINCT FROM COALESCE(new_data->>'backup_hash',new_data->>'backup_sha256') OR NEW.backup_path IS DISTINCT FROM 'restic:'||(binding.result_json::jsonb->>'snapshot') THEN RAISE EXCEPTION 'Completed matching encrypted restore trial required' USING ERRCODE='23514';END IF;
   END IF;
  ELSIF OLD.status='rehearsed' AND NEW.status=(CASE TG_TABLE_NAME WHEN 'accounting_opening_documents' THEN 'posted' ELSE 'applied' END) THEN
   IF new_data-ARRAY['status','journal_id','applied_at'] IS DISTINCT FROM old_data-ARRAY['status','journal_id','applied_at'] THEN RAISE EXCEPTION 'Approved restore proof is immutable during application' USING ERRCODE='23514';END IF;
   IF TG_TABLE_NAME='financial_corrections' THEN IF NOT EXISTS(SELECT 1 FROM ${q('effective_invoices')} i WHERE i.id=NEW.invoice_id AND i.branch_id=NEW.branch_id AND i.stored_paid=NEW.expected_paid AND i.paid=NEW.expected_paid) THEN RAISE EXCEPTION 'Correction must match actual immutable settlement evidence' USING ERRCODE='23514';END IF;END IF;
   IF TG_TABLE_NAME='accounting_opening_documents' THEN IF (jsonb_array_length(NEW.lines_json::jsonb)=0 AND NEW.journal_id IS NOT NULL OR jsonb_array_length(NEW.lines_json::jsonb)>0 AND NOT EXISTS(SELECT 1 FROM ${q('accounting_journals')} j WHERE j.id=NEW.journal_id AND j.state='posted' AND j.branch_id=NEW.branch_id AND j.source_type='opening' AND j.source_id=NEW.id::text)) THEN RAISE EXCEPTION 'Opening requires its actual posted source journal' USING ERRCODE='23514';END IF;END IF;
  ELSE RAISE EXCEPTION 'Invalid financial setup transition' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;END`;
 const binding=`DECLARE actor bigint:=NULLIF(current_setting('repaid.setup_actor',true),'')::bigint; subject record; BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Financial restore request identity is immutable' USING ERRCODE='23514';END IF;
 IF NOT ${authority} OR NEW.requested_by IS DISTINCT FROM actor OR NOT EXISTS(SELECT 1 FROM ${q('pg_recovery_jobs')} j WHERE j.id=NEW.job_id AND j.action='rehearse' AND j.state='queued' AND j.requested_by=actor AND j.transaction_id=pg_current_xact_id()::text) THEN RAISE EXCEPTION 'Financial restore request requires its current durable recovery job' USING ERRCODE='23514';END IF;
 IF NEW.subject_kind='opening' THEN SELECT status,document_hash hash,source_hash INTO subject FROM ${q('accounting_opening_documents')} WHERE id=NEW.subject_id;
 ELSE SELECT status,evidence_hash hash,evidence_hash source_hash INTO subject FROM ${q('financial_corrections')} WHERE id=NEW.subject_id;END IF;
 IF subject.status IS DISTINCT FROM 'approved' OR subject.hash IS DISTINCT FROM NEW.document_hash OR subject.source_hash IS DISTINCT FROM NEW.source_hash THEN RAISE EXCEPTION 'Restore subject must match its approved original evidence' USING ERRCODE='23514';END IF;RETURN NEW;END`;
 const receipt=`DECLARE actor bigint:=NULLIF(current_setting('repaid.setup_actor',true),'')::bigint; BEGIN
 IF NOT ${trial} AND NOT EXISTS(SELECT 1 FROM ${q('operation_receipts')} r WHERE r.actor_id=actor AND r.branch_id=NEW.branch_id AND r.operation='accounting' AND r.operation_key=current_setting('repaid.setup_operation_key',true) AND (r.result_json::jsonb->>'id')::bigint=NEW.id) THEN RAISE EXCEPTION 'Financial setup requires its atomic durable command receipt' USING ERRCODE='23514';END IF;RETURN NULL;END`;
 const openingPost=`DECLARE document record; actual jsonb; BEGIN
 IF NEW.source_type='opening' AND NEW.state='posted' AND OLD.state='draft' THEN
  SELECT * INTO document FROM ${q('accounting_opening_documents')} WHERE id::text=NEW.source_id AND branch_id=NEW.branch_id AND status='rehearsed';
  SELECT jsonb_agg(to_jsonb(l)-ARRAY['id','journal_id'] ORDER BY l.position) INTO actual FROM ${q('accounting_lines')} l WHERE l.journal_id=NEW.id;
  IF document.id IS NULL OR document.cutover_date IS DISTINCT FROM NEW.posting_date OR document.lines_json::jsonb IS DISTINCT FROM actual OR NEW.posted_by IS DISTINCT FROM NULLIF(current_setting('repaid.setup_actor',true),'')::bigint THEN RAISE EXCEPTION 'Opening journal must exactly match its independently approved trial document' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;END`;
 const correctionSource=postgresCustomerFinanceSourceGuardBody(schema).replace('BEGIN',()=>`BEGIN
 IF TG_OP='UPDATE' AND TG_TABLE_NAME='invoices' AND (to_jsonb(NEW)-ARRAY['paid','status'])=(to_jsonb(OLD)-ARRAY['paid','status']) AND EXISTS(
  SELECT 1 FROM ${q('financial_corrections')} c JOIN ${q('users')} u ON u.id=NULLIF(current_setting('repaid.setup_actor',true),'')::bigint
  WHERE c.id=NULLIF(current_setting('repaid.setup_correction',true),'')::bigint AND c.invoice_id=NEW.id AND c.branch_id=NEW.branch_id AND c.status='applied' AND c.approved_by<>c.proposed_by AND c.backup_sha256 IS NOT NULL AND c.rehearsal_json IS NOT NULL AND c.expected_paid=NEW.paid AND (c.evidence_json::jsonb->'invoice'->>'paid')::bigint=OLD.paid AND c.evidence_json::jsonb->'invoice'->>'status'=OLD.status AND u.is_active=1 AND u.role IN ('owner','admin') AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='deny' AND p.perm IN ('finance.manage','finance.*','*'))
 ) THEN RETURN NULL;END IF;
 `);
 return {q,functions:{pg_financial_setup_guard:guard,pg_financial_rehearsal_guard:binding,pg_financial_setup_receipt:receipt,pg_opening_journal_guard:openingPost,pg_finance_setup_source_required:correctionSource}};
}
export function postgresFinancialSetupStatements(schema:string){const {q,functions}=definitions(schema);return [
 `CREATE TABLE ${q('pg_financial_rehearsals')}(job_id bigint PRIMARY KEY REFERENCES ${q('pg_recovery_jobs')}(id),subject_kind text NOT NULL CHECK(subject_kind IN ('opening','correction')),subject_id bigint NOT NULL CHECK(subject_id>0),requested_by bigint NOT NULL REFERENCES ${q('users')}(id),document_hash text NOT NULL CHECK(document_hash ~ '^[a-f0-9]{64}$'),source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'))`,
 ...Object.entries(functions).map(([name,body])=>`CREATE FUNCTION ${q(name)}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $setup$${body}$setup$`),
 ...['accounting_opening_documents','accounting_opening_event_links','financial_corrections'].flatMap(table=>[
  `DROP TRIGGER repaid_unported_write ON ${q(table)}`,
  `CREATE TRIGGER pg_financial_setup_write BEFORE INSERT OR UPDATE OR DELETE ON ${q(table)} FOR EACH ROW EXECUTE FUNCTION ${q('pg_financial_setup_guard')}()`,
  `CREATE TRIGGER pg_financial_setup_truncate BEFORE TRUNCATE ON ${q(table)} FOR EACH STATEMENT EXECUTE FUNCTION ${q('pg_financial_setup_guard')}()`,
  ...(table==='accounting_opening_event_links'?[]:[`CREATE CONSTRAINT TRIGGER pg_financial_setup_receipt AFTER INSERT OR UPDATE ON ${q(table)} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${q('pg_financial_setup_receipt')}()`]),
 ]),
 `CREATE TRIGGER pg_financial_rehearsal_write BEFORE INSERT OR UPDATE OR DELETE ON ${q('pg_financial_rehearsals')} FOR EACH ROW EXECUTE FUNCTION ${q('pg_financial_rehearsal_guard')}()`,
 `CREATE TRIGGER pg_financial_rehearsal_truncate BEFORE TRUNCATE ON ${q('pg_financial_rehearsals')} FOR EACH STATEMENT EXECUTE FUNCTION ${q('pg_financial_rehearsal_guard')}()`,
 `CREATE TRIGGER pg_opening_journal_guard BEFORE UPDATE ON ${q('accounting_journals')} FOR EACH ROW EXECUTE FUNCTION ${q('pg_opening_journal_guard')}()`,
 `DROP TRIGGER repaid_financial_source_required ON ${q('invoices')}`,
 `CREATE CONSTRAINT TRIGGER repaid_financial_source_required AFTER INSERT OR UPDATE ON ${q('invoices')} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${q('pg_finance_setup_source_required')}()`,
 ...additionalSources.map(table=>`CREATE TRIGGER aa_financial_cutover_boundary BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${q(table)} FOR EACH STATEMENT EXECUTE FUNCTION ${q('pg_financial_cutover_lock')}()`),
 ];}
export async function verifyPostgresFinancialSetupGuards(db:PostgresDatabase,schema:string){
 const multiRoles=await postgresMultiRoleSchema(db,schema);
 const {functions}=definitions(schema),rows=(await db.query(`SELECT p.proname,p.prosrc,p.prosecdef,p.proconfig,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname=ANY($2::text[])`,[schema,Object.keys(functions)])).rows;
 for(const [name,body]of Object.entries(functions)){const row=rows.find(row=>row.proname===name);if(!row||row.prosrc!==(multiRoles?postgresMultiRoleGuardBody(name,body):body)||row.prosecdef||row.lanname!=='plpgsql'||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Financial setup guard missing or altered');}
 const triggers=(await db.query(`SELECT c.relname,t.tgname,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgnargs,t.tgqual IS NOT NULL conditional,p.proname,pn.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace WHERE n.nspname=$1 AND NOT t.tgisinternal`,[schema])).rows;
 const expected:Array<[string,string,number,boolean,string]>=additionalSources.map(table=>[table,'aa_financial_cutover_boundary',62,false,'pg_financial_cutover_lock']);
 for(const table of ['accounting_opening_documents','accounting_opening_event_links','financial_corrections']){expected.push([table,'pg_financial_setup_write',31,false,'pg_financial_setup_guard'],[table,'pg_financial_setup_truncate',34,false,'pg_financial_setup_guard']);if(table!=='accounting_opening_event_links')expected.push([table,'pg_financial_setup_receipt',21,true,'pg_financial_setup_receipt']);}
 expected.push(['pg_financial_rehearsals','pg_financial_rehearsal_write',31,false,'pg_financial_rehearsal_guard'],['pg_financial_rehearsals','pg_financial_rehearsal_truncate',34,false,'pg_financial_rehearsal_guard'],['accounting_journals','pg_opening_journal_guard',19,false,'pg_opening_journal_guard'],['invoices','repaid_financial_source_required',21,true,'pg_finance_setup_source_required']);
 for(const [table,name,mask,deferred,fn]of expected){const row=triggers.find(row=>row.relname===table&&row.tgname===name);if(!row||row.tgtype!==mask||row.tgenabled!=='O'||row.tgdeferrable!==deferred||row.tginitdeferred!==deferred||row.tgnargs!==0||row.conditional||row.proname!==fn||row.nspname!==schema)throw Error('Financial setup/admission trigger missing or altered');}
 return {verified:true};
}
