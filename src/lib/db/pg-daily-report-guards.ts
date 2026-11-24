import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

export function postgresDailyReportStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name),guard=`DECLARE actor bigint;reason text;BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'Daily report evidence is retained' USING ERRCODE='23514';END IF;
 actor:=NULLIF(current_setting('repaid.daily_report_actor',true),'')::bigint;reason:=current_setting('repaid.daily_report_reason',true);
 IF actor IS DISTINCT FROM NEW.user_id OR NOT EXISTS(SELECT 1 FROM ${q('users')} u JOIN ${q('branches')} b ON b.id=NEW.branch_id WHERE u.id=actor AND u.is_active=1 AND b.is_active=1 AND (u.role IN ('owner','admin') OR u.branch_id=NEW.branch_id)) THEN RAISE EXCEPTION 'Only current author can sign or edit the report' USING ERRCODE='23514';END IF;
 IF NEW.status IS NULL OR NEW.status NOT IN ('draft','submitted') OR NEW.mood IS NULL OR NEW.mood NOT BETWEEN 1 AND 5 OR NEW.revision IS NULL OR NEW.revision<0 OR NEW.worked_minutes IS NULL OR NEW.worked_minutes NOT BETWEEN 0 AND 9007199254740991 OR NEW.ticket_count IS NULL OR NEW.ticket_count NOT BETWEEN 0 AND 2000 OR jsonb_typeof(NEW.tickets_json::jsonb) IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.tickets_json::jsonb) IS DISTINCT FROM NEW.ticket_count OR length(NEW.tickets_json)>1000000 THEN RAISE EXCEPTION 'Invalid real daily activity snapshot' USING ERRCODE='23514';END IF;
 IF NEW.report_date IS NULL OR (CASE WHEN pg_input_is_valid(NEW.report_date,'date') THEN to_char(NEW.report_date::date,'YYYY-MM-DD') IS DISTINCT FROM NEW.report_date ELSE TRUE END) OR NEW.status='submitted' AND (COALESCE(length(btrim(NEW.summary)),0)<10 OR NEW.submitted_at IS NULL) OR length(NEW.summary)>10000 OR length(NEW.achievements)>10000 OR length(NEW.blockers)>10000 OR length(NEW.tomorrow)>10000 OR NEW.shift_start!~'^$|^([01][0-9]|2[0-3]):[0-5][0-9]$' OR NEW.shift_end!~'^$|^([01][0-9]|2[0-3]):[0-5][0-9]$' OR NEW.signature_data IS NOT NULL AND (length(NEW.signature_data)>500000 OR NEW.signature_data!~'^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$') THEN RAISE EXCEPTION 'Invalid daily report content or signature' USING ERRCODE='23514';END IF;
 IF TG_OP='INSERT' THEN IF NEW.revision<>0 OR NEW.reviewed_by IS NOT NULL OR COALESCE(NEW.review_note,'')<>'' THEN RAISE EXCEPTION 'New author report starts at revision zero' USING ERRCODE='23514';END IF;
 ELSE
  IF (to_jsonb(NEW)-ARRAY['summary','achievements','blockers','tomorrow','mood','worked_minutes','ticket_count','tickets_json','shift_start','shift_end','signature_data','status','submitted_at','updated_at','revision']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['summary','achievements','blockers','tomorrow','mood','worked_minutes','ticket_count','tickets_json','shift_start','shift_end','signature_data','status','submitted_at','updated_at','revision']) OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'Daily report identity and revisions are immutable' USING ERRCODE='23514';END IF;
  IF (OLD.status='submitted' OR OLD.signature_data IS NOT NULL) AND (NEW.status IS DISTINCT FROM 'submitted' OR NEW.signature_data IS NULL OR NEW.signature_data IS NOT DISTINCT FROM OLD.signature_data OR COALESCE(current_setting('repaid.daily_report_resign',true),'')<>'1' OR COALESCE(length(btrim(reason)),0) NOT BETWEEN 10 AND 1000) THEN RAISE EXCEPTION 'Final evidence correction requires fresh author signature and reason' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;END`,archive=`DECLARE actor bigint;reason text;BEGIN
 actor:=NULLIF(current_setting('repaid.daily_report_actor',true),'')::bigint;reason:=COALESCE(NULLIF(current_setting('repaid.daily_report_reason',true),''),'ثبت توسط نویسندهٔ گزارش');
 IF TG_OP='UPDATE' THEN INSERT INTO ${q('daily_report_versions')}(report_id,revision,snapshot_json,actor_id,reason) VALUES(OLD.id,OLD.revision,to_jsonb(OLD)::text,actor,'حفظ نسخهٔ اصلی پیش از اصلاح توسط نویسنده') ON CONFLICT(report_id,revision) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM ${q('daily_report_versions')} v WHERE v.report_id=OLD.id AND v.revision=OLD.revision AND v.snapshot_json::jsonb=to_jsonb(OLD)) THEN RAISE EXCEPTION 'Archived report differs from original evidence' USING ERRCODE='23514';END IF;
 END IF;
 INSERT INTO ${q('daily_report_versions')}(report_id,revision,snapshot_json,actor_id,reason) VALUES(NEW.id,NEW.revision,to_jsonb(NEW)::text,actor,reason);
 INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id,"before","after",branch_id) VALUES(actor,CASE WHEN NEW.status='submitted' THEN 'submit' ELSE 'update' END,'daily_report',NEW.id,CASE WHEN TG_OP='INSERT' THEN NULL ELSE jsonb_build_object('report_date',OLD.report_date,'revision',OLD.revision,'status',OLD.status)::text END,jsonb_build_object('status',NEW.status,'mood',NEW.mood,'revision',NEW.revision,'reason',reason)::text,NEW.branch_id);RETURN NULL;END`,version=`BEGIN
 IF TG_OP<>'INSERT' OR pg_trigger_depth()<2 THEN RAISE EXCEPTION 'Report versions are immutable author evidence' USING ERRCODE='23514';END IF;
 IF NEW.actor_id IS DISTINCT FROM NULLIF(current_setting('repaid.daily_report_actor',true),'')::bigint OR NOT EXISTS(SELECT 1 FROM ${q('daily_reports')} r WHERE r.id=NEW.report_id AND r.user_id=NEW.actor_id AND NEW.revision BETWEEN 0 AND r.revision) OR jsonb_typeof(NEW.snapshot_json::jsonb) IS DISTINCT FROM 'object' OR NEW.snapshot_json::jsonb->>'id' IS DISTINCT FROM NEW.report_id::text OR NEW.snapshot_json::jsonb->>'revision' IS DISTINCT FROM NEW.revision::text THEN RAISE EXCEPTION 'Version must belong to its author and source report' USING ERRCODE='23514';END IF;RETURN NEW;END`;
 return [
  `CREATE FUNCTION ${q('repaid_daily_report_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $daily$${guard}$daily$`,
  `CREATE FUNCTION ${q('repaid_daily_report_archive')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $daily$${archive}$daily$`,
  `CREATE FUNCTION ${q('repaid_daily_report_version')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $daily$${version}$daily$`,
  ...['daily_reports','daily_report_versions'].map(table=>`DROP TRIGGER repaid_unported_write ON ${q(table)}`),
  `CREATE TRIGGER repaid_daily_report_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q('daily_reports')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_daily_report_guard')}()`,
  `CREATE TRIGGER repaid_daily_report_archive AFTER INSERT OR UPDATE ON ${q('daily_reports')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_daily_report_archive')}()`,
  `CREATE TRIGGER repaid_daily_report_truncate BEFORE TRUNCATE ON ${q('daily_reports')} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_daily_report_guard')}()`,
  `CREATE TRIGGER repaid_daily_report_version BEFORE INSERT OR UPDATE OR DELETE ON ${q('daily_report_versions')} FOR EACH ROW EXECUTE FUNCTION ${q('repaid_daily_report_version')}()`,
  `CREATE TRIGGER repaid_daily_report_version_truncate BEFORE TRUNCATE ON ${q('daily_report_versions')} FOR EACH STATEMENT EXECUTE FUNCTION ${q('repaid_daily_report_version')}()`,
 ];
}
export async function verifyPostgresDailyReportGuards(db:PostgresDatabase,schema:string){
 const statements=postgresDailyReportStatements(schema);
 for(const [index,name]of ['repaid_daily_report_guard','repaid_daily_report_archive','repaid_daily_report_version'].entries()){
  const result=await db.query(`SELECT p.prosrc,p.prosecdef,p.pronargs,p.proconfig,p.provolatile,p.prorettype::regtype::text result,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=$1 AND p.proname=$2`,[schema,name]),row=result.rows[0];
  if(result.rowCount!==1||row.prosrc!==statements[index].split('$daily$')[1]||row.prosecdef||row.pronargs!==0||row.provolatile!=='v'||row.result!=='trigger'||row.lanname!=='plpgsql'||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog']))throw Error('Daily report evidence function missing or altered');
 }
 for(const table of ['daily_reports','daily_report_versions']){
  const triggers=(await db.query(`SELECT t.tgname,t.tgtype,t.tgenabled,t.tgnargs,t.tgqual IS NOT NULL conditional,t.tgdeferrable,t.tginitdeferred,p.proname,nf.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname=$2 AND NOT t.tgisinternal`,[schema,table])).rows;
  const expected=table==='daily_reports'?[['repaid_daily_report_guard',31,'repaid_daily_report_guard'],['repaid_daily_report_archive',21,'repaid_daily_report_archive'],['repaid_daily_report_truncate',34,'repaid_daily_report_guard']]:[['repaid_daily_report_version',31,'repaid_daily_report_version'],['repaid_daily_report_version_truncate',34,'repaid_daily_report_version']];
  for(const [name,mask,fn]of expected){const row=triggers.find(r=>r.tgname===name);if(!row||row.tgtype!==mask||row.tgenabled!=='O'||row.tgnargs!==0||row.conditional||row.tgdeferrable||row.tginitdeferred||row.proname!==fn||row.nspname!==schema)throw Error('Daily report evidence trigger missing or altered');}if(triggers.some(row=>row.tgname==='repaid_unported_write'))throw Error('Daily report write fence remains');
 }return {verified:true};
}
