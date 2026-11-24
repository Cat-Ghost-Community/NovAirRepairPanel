import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

export function postgresSmsStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 const catalog=`DECLARE actor bigint;BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'SMS automation history is retained' USING ERRCODE='23514';END IF;
 actor:=NULLIF(current_setting('repaid.sms_actor',true),'')::bigint;
 IF NOT EXISTS(SELECT 1 FROM ${q('users')} u WHERE u.id=actor AND u.is_active=1 AND u.role IN ('owner','admin') AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='deny' AND p.perm IN ('communication.manage','communication.*','*'))) THEN RAISE EXCEPTION 'Current SMS administrator required' USING ERRCODE='23514';END IF;
 IF NEW.version IS NULL OR NEW.version IS DISTINCT FROM (CASE WHEN TG_OP='INSERT' THEN CASE WHEN TG_TABLE_NAME='sms_event_rules' THEN 1 ELSE 0 END ELSE OLD.version+1 END) THEN RAISE EXCEPTION 'SMS configuration revision mismatch' USING ERRCODE='23514';END IF;
 IF TG_TABLE_NAME='message_templates' THEN
  IF TG_OP='UPDATE' AND (NEW.id,NEW.event,NEW.channel) IS DISTINCT FROM (OLD.id,OLD.event,OLD.channel) THEN RAISE EXCEPTION 'SMS template identity immutable' USING ERRCODE='23514';END IF;
  IF NEW.channel IS DISTINCT FROM 'sms' OR COALESCE(length(btrim(NEW.name)),0) NOT BETWEEN 1 AND 120 OR COALESCE(length(btrim(NEW.body)),0) NOT BETWEEN 1 AND 2000 OR NEW.mode IS NULL OR NEW.mode NOT IN ('text','verify') OR NEW.is_active IS NULL OR NEW.is_active NOT IN (0,1) OR jsonb_typeof(NEW.parameters_json::jsonb) IS DISTINCT FROM 'array' OR NEW.mode='verify' AND (NEW.provider_template_id IS NULL OR NEW.provider_template_id NOT BETWEEN 1 AND 9007199254740991 OR jsonb_array_length(NEW.parameters_json::jsonb) NOT BETWEEN 1 AND 10) OR NEW.mode='text' AND (NEW.provider_template_id IS NOT NULL OR NEW.parameters_json::jsonb<>'[]'::jsonb) THEN RAISE EXCEPTION 'Invalid SMS template' USING ERRCODE='23514';END IF;
 ELSE
  IF TG_OP='UPDATE' AND NEW.event IS DISTINCT FROM OLD.event OR NEW.enabled IS NULL OR NEW.enabled NOT IN (0,1) OR NOT (NEW.event='estimate_ready' OR EXISTS(SELECT 1 FROM ${q('repair_statuses')} WHERE name=NEW.event)) OR NEW.template_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${q('message_templates')} WHERE id=NEW.template_id AND channel='sms') THEN RAISE EXCEPTION 'Invalid SMS event rule' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;END`;
 const message=`DECLARE action text;actor bigint;ticket record;cmd record;BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'SMS evidence retained' USING ERRCODE='23514';END IF;
 action:=current_setting('repaid.sms_action',true);actor:=NULLIF(current_setting('repaid.sms_actor',true),'')::bigint;
 IF TG_OP='UPDATE' AND action='recovery' THEN
  IF current_database()!~'^repaid_opening_[a-f0-9]{24}$' OR EXISTS(SELECT 1 FROM ${q('sessions')}) OR NOT EXISTS(SELECT 1 FROM ${q('settings')} WHERE key='sms_auto_send' AND value='0') OR NOT EXISTS(SELECT 1 FROM ${q('settings')} WHERE key='sms_provider' AND value='none') OR OLD.channel IS DISTINCT FROM 'sms' OR OLD.direction IS DISTINCT FROM 'out' OR OLD.status NOT IN ('queued','sending','failed') OR NEW.status IS DISTINCT FROM 'unknown' OR NEW.processing_at IS NOT NULL OR NEW.dispatch_claim IS NOT NULL OR (to_jsonb(NEW)-ARRAY['status','processing_at','dispatch_claim','last_error']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','processing_at','dispatch_claim','last_error']) THEN RAISE EXCEPTION 'Only isolated recovery quarantine may reconcile restored messages' USING ERRCODE='23514';END IF;RETURN NEW;
 END IF;
 IF NEW.channel IS DISTINCT FROM 'sms' OR NEW.direction IS DISTINCT FROM 'out' OR NEW.attempts IS NULL OR NEW.attempts<0 OR NEW.status IS NULL OR NEW.status NOT IN ('queued','sending','sent','failed','unknown','cancelled','delivered') THEN RAISE EXCEPTION 'Invalid outbound SMS state' USING ERRCODE='23514';END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.work_command_id IS NOT NULL THEN
   SELECT * INTO cmd FROM ${q('pg_repair_work_commands')} WHERE id=NEW.work_command_id AND id=NULLIF(current_setting('repaid.work_id',true),'')::bigint AND transaction_id=pg_current_xact_id() AND after_json IS NULL;
   IF cmd.id IS NULL OR cmd.ticket_id IS DISTINCT FROM NEW.ticket_id OR cmd.actor_id IS DISTINCT FROM NEW.user_id OR NOT EXISTS(SELECT 1 FROM ${q('repair_status_history')} WHERE ticket_id=NEW.ticket_id AND work_command_id=cmd.id) THEN RAISE EXCEPTION 'Automatic SMS requires its real transition' USING ERRCODE='23514';END IF;
  ELSIF action IS DISTINCT FROM 'enqueue' OR actor IS DISTINCT FROM NEW.user_id OR NOT EXISTS(SELECT 1 FROM ${q('users')} WHERE id=actor AND is_active=1) THEN RAISE EXCEPTION 'SMS enqueue context missing' USING ERRCODE='23514';END IF;
  SELECT * INTO ticket FROM ${q('repair_tickets')} WHERE id=NEW.ticket_id;
  IF NEW.status<>'queued' OR NEW.attempts<>0 OR NEW.dispatch_claim IS NOT NULL OR NEW.provider_message_id IS NOT NULL OR NEW.processing_at IS NOT NULL OR COALESCE(length(btrim(NEW.body)),0) NOT BETWEEN 1 AND 2000 OR NEW.branch_id IS NULL OR NOT EXISTS(SELECT 1 FROM ${q('customers')} c JOIN ${q('customer_branch_access')} a ON a.customer_id=c.id WHERE c.id=NEW.customer_id AND a.branch_id=NEW.branch_id) OR NEW.ticket_id IS NOT NULL AND (ticket.id IS NULL OR ticket.customer_id IS DISTINCT FROM NEW.customer_id OR ticket.branch_id IS DISTINCT FROM NEW.branch_id) OR jsonb_typeof(NEW.payload_json::jsonb) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid queued SMS source' USING ERRCODE='23514';END IF;RETURN NEW;
 END IF;
 IF (to_jsonb(NEW)-ARRAY['status','last_error','provider','recipient','provider_message_id','provider_pack_id','attempts','processing_at','dispatch_claim','delivery_state','delivery_checked_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','last_error','provider','recipient','provider_message_id','provider_pack_id','attempts','processing_at','dispatch_claim','delivery_state','delivery_checked_at']) THEN RAISE EXCEPTION 'SMS source content immutable' USING ERRCODE='23514';END IF;
 IF action='claim' THEN
  IF OLD.status NOT IN ('queued','failed') OR NEW.status<>'sending' OR NEW.attempts<>OLD.attempts+1 OR NEW.processing_at IS NULL OR NEW.dispatch_claim IS NULL OR NEW.dispatch_claim!~'^[a-f0-9]{32}$' OR NEW.provider_message_id IS NOT NULL OR NEW.provider_pack_id IS NOT NULL OR NEW.last_error IS NOT NULL OR NEW.delivery_state IS DISTINCT FROM OLD.delivery_state OR NEW.delivery_checked_at IS DISTINCT FROM OLD.delivery_checked_at THEN RAISE EXCEPTION 'Invalid exclusive SMS claim' USING ERRCODE='23514';END IF;
 ELSE
  IF (NEW.provider,NEW.recipient,NEW.attempts) IS DISTINCT FROM (OLD.provider,OLD.recipient,OLD.attempts) THEN RAISE EXCEPTION 'Only claims may change SMS routing or attempts' USING ERRCODE='23514';END IF;
  IF action='result' THEN
   IF OLD.status NOT IN ('sending','unknown') OR OLD.dispatch_claim IS NULL OR OLD.dispatch_claim IS DISTINCT FROM current_setting('repaid.sms_claim',true) OR NEW.status NOT IN ('sent','failed','unknown') OR NEW.processing_at IS NOT NULL OR NEW.dispatch_claim IS DISTINCT FROM OLD.dispatch_claim OR NEW.delivery_state IS DISTINCT FROM OLD.delivery_state OR NEW.delivery_checked_at IS DISTINCT FROM OLD.delivery_checked_at OR NEW.status='sent' AND NEW.provider='smsir' AND COALESCE(NEW.provider_message_id,'')!~'^[0-9]+$' THEN RAISE EXCEPTION 'Stale SMS acknowledgement' USING ERRCODE='23514';END IF;
  ELSIF action='stale' THEN
   IF OLD.status<>'sending' OR OLD.processing_at IS NOT NULL AND OLD.processing_at>extract(epoch FROM clock_timestamp())*1000-120000 OR NEW.status<>'unknown' OR NEW.processing_at IS NOT NULL OR NEW.dispatch_claim IS DISTINCT FROM OLD.dispatch_claim THEN RAISE EXCEPTION 'SMS claim is still active' USING ERRCODE='23514';END IF;
  ELSIF action='report' THEN
   IF OLD.provider IS DISTINCT FROM 'smsir' OR OLD.provider_message_id IS NULL OR OLD.status NOT IN ('sent','unknown','delivered') OR NEW.status IS DISTINCT FROM OLD.status OR (NEW.provider_message_id,NEW.provider_pack_id,NEW.processing_at,NEW.dispatch_claim,NEW.last_error) IS DISTINCT FROM (OLD.provider_message_id,OLD.provider_pack_id,OLD.processing_at,OLD.dispatch_claim,OLD.last_error) OR NEW.delivery_checked_at IS NULL THEN RAISE EXCEPTION 'Invalid provider delivery evidence' USING ERRCODE='23514';END IF;
  ELSIF action IN ('cancel','requeue') THEN
   IF NOT EXISTS(SELECT 1 FROM ${q('users')} WHERE id=actor AND is_active=1) OR action='cancel' AND (OLD.status<>'queued' OR NEW.status<>'cancelled') OR action='requeue' AND (OLD.status<>'unknown' OR OLD.provider_message_id IS NOT NULL OR NEW.status<>'queued' OR NOT EXISTS(SELECT 1 FROM ${q('users')} WHERE id=actor AND role IN ('owner','admin'))) OR NEW.processing_at IS NOT NULL OR NEW.dispatch_claim IS NOT NULL THEN RAISE EXCEPTION 'Invalid current-actor SMS reconciliation' USING ERRCODE='23514';END IF;
  ELSE RAISE EXCEPTION 'Native SMS command context required' USING ERRCODE='23514';END IF;
  IF action NOT IN ('result','report') AND (NEW.provider_message_id,NEW.provider_pack_id,NEW.delivery_state,NEW.delivery_checked_at) IS DISTINCT FROM (OLD.provider_message_id,OLD.provider_pack_id,OLD.delivery_state,OLD.delivery_checked_at) THEN RAISE EXCEPTION 'Provider evidence immutable outside acknowledgement' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;END`;
 return [
  `CREATE FUNCTION ${q('repaid_sms_catalog_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $sms$${catalog}$sms$`,
  `CREATE OR REPLACE FUNCTION ${q('pg_repair_work_message_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $sms$${message}$sms$`,
  `ALTER TABLE ${q('messages')} ADD COLUMN dispatch_claim text COLLATE "C"`,
  ...['message_templates','sms_event_rules'].flatMap(table=>[
   `DROP TRIGGER repaid_unported_write ON ${q(table)}`,
   `CREATE TRIGGER repaid_sms_catalog_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q(table)} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_sms_catalog_guard')}()`,
   `CREATE TRIGGER repaid_sms_catalog_truncate BEFORE TRUNCATE ON ${q(table)} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_sms_catalog_guard')}()`,
  ]),
  `CREATE INDEX pg_sms_pending_queue ON ${q('messages')}(id) WHERE channel='sms' AND direction='out' AND status='queued'`,
  `CREATE INDEX pg_sms_branch_history ON ${q('messages')}(branch_id,id DESC) WHERE channel='sms'`,
 ];
}
export function postgresSmsMessageGuardBody(schema:string){return postgresSmsStatements(schema)[1].split('$sms$')[1];}
export async function verifyPostgresSmsGuards(db:PostgresDatabase,schema:string){
 const statements=postgresSmsStatements(schema);
 for(const [index,name]of ['repaid_sms_catalog_guard','pg_repair_work_message_guard'].entries()){
  const rows=(await db.query(`SELECT p.prosrc,p.prosecdef,p.pronargs,p.provolatile,p.proconfig,p.prorettype::regtype::text result,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname=$2`,[schema,name])).rows;
  if(rows.length!==1||rows[0].prosrc!==statements[index].split('$sms$')[1]||rows[0].prosecdef||rows[0].pronargs!==0||rows[0].provolatile!=='v'||rows[0].result!=='trigger'||rows[0].lanname!=='plpgsql'||JSON.stringify(rows[0].proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Native SMS evidence guard missing or altered');
 }
 for(const table of ['message_templates','sms_event_rules']){
  const rows=(await db.query(`SELECT t.tgname,t.tgenabled,t.tgtype,t.tgnargs,t.tgqual IS NOT NULL conditional,p.proname,nf.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname=$2 AND NOT t.tgisinternal`,[schema,table])).rows;
  for(const [name,mask]of [['repaid_sms_catalog_guard',31],['repaid_sms_catalog_truncate',34]]){const row=rows.find(r=>r.tgname===name);if(!row||row.tgenabled!=='O'||row.tgtype!==mask||row.tgnargs!==0||row.conditional||row.proname!=='repaid_sms_catalog_guard'||row.nspname!==schema)throw Error('Native SMS catalog trigger missing or altered');}if(rows.some(row=>row.tgname==='repaid_unported_write'))throw Error('SMS automation remains fenced');
 }return {verified:true};
}
