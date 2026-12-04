import {postgresRelation} from './postgres-auth';

export function postgresLiveChannel(schema: string) {
  postgresRelation(schema,'repair_tickets');
  return 'repaid_live_'+schema;
}

export function postgresLiveStatements(schema: string) {
  const q = (name:string) => postgresRelation(schema,name);
  const channel = postgresLiveChannel(schema);
  const sources = [
    ['repair_tickets','repairs','branch_id'],
    ['customers','repairs','branch_id'],
    ['devices','repairs','branch_id'],
    ['branch_repair_referrals','referrals','source_branch_id'],
    ['branch_repair_referrals','referrals','destination_branch_id'],
    ['notifications','notifications','user_id'],
    ['audit_logs','operations','branch_id'],
  ];
  return [
    `CREATE FUNCTION ${q('notify_panel_change')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
      DECLARE previous text; next text;
      BEGIN
        IF TG_ARGV[1]='branch_id' THEN previous:=OLD.branch_id; next:=NEW.branch_id;
        ELSIF TG_ARGV[1]='source_branch_id' THEN previous:=OLD.source_branch_id; next:=NEW.source_branch_id;
        ELSIF TG_ARGV[1]='destination_branch_id' THEN previous:=OLD.destination_branch_id; next:=NEW.destination_branch_id;
        ELSIF TG_ARGV[1]='user_id' THEN previous:=OLD.user_id; next:=NEW.user_id;
        END IF;
        IF previous IS NOT NULL AND previous IS DISTINCT FROM next THEN
          PERFORM pg_notify('${channel}',TG_ARGV[0]||':'||previous);
        END IF;
        IF next IS NOT NULL THEN PERFORM pg_notify('${channel}',TG_ARGV[0]||':'||next); END IF;
        RETURN NULL;
      END $$`,
    ...sources.map(([table,topic,key])=>`CREATE TRIGGER live_${key} AFTER ${table==='audit_logs'?'INSERT':'INSERT OR UPDATE OR DELETE'} ON ${q(table)}
      FOR EACH ROW ${table==='audit_logs'?"WHEN (NEW.entity NOT IN ('notification','chat'))":''}
      EXECUTE FUNCTION ${q('notify_panel_change')}('${topic}','${key}')`),
    `CREATE FUNCTION ${q('notify_chat_members')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
      BEGIN
        PERFORM pg_notify('${channel}','chat:'||recipient.user_id)
        FROM ${q('chat_members')} recipient
        WHERE recipient.conversation_id=NEW.conversation_id AND recipient.left_at IS NULL
          AND recipient.user_id IS DISTINCT FROM NEW.actor_id;
        RETURN NULL;
      END $$`,
    `CREATE TRIGGER live_chat_event AFTER INSERT ON ${q('chat_events')} FOR EACH ROW
      WHEN (NEW.type<>'read') EXECUTE FUNCTION ${q('notify_chat_members')}()`,
    `CREATE FUNCTION ${q('managed_qc_approved')}(repair_id bigint, status_id bigint) RETURNS boolean
      LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
      SELECT COALESCE((
        SELECT w.kind='qc' AND w.after_json->>'qc_status'='passed'
        FROM ${q('pg_repair_work_commands')} w
        WHERE w.ticket_id=repair_id AND w.after_json IS NOT NULL
          AND (w.kind='qc' OR w.kind='checklist' AND w.before_json->'checklist' IS DISTINCT FROM w.after_json->'checklist'
            OR w.before_json->>'status_id' IS DISTINCT FROM w.after_json->>'status_id')
        ORDER BY w.expected_version DESC LIMIT 1
      ),false) AND EXISTS(SELECT 1 FROM ${q('repair_statuses')} s WHERE s.id=status_id AND s.name='Quality Control')
      $$`,
    `CREATE OR REPLACE FUNCTION ${q('require_qc_before_repair_handoff')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
      BEGIN
        IF NOT EXISTS(SELECT 1 FROM ${q('repair_tickets')} t WHERE t.id=NEW.ticket_id AND ${q('managed_qc_approved')}(t.id,t.status_id))
        THEN RAISE EXCEPTION 'Current quality control approval required before repair handoff' USING ERRCODE='23514'; END IF;
        RETURN NEW;
      END $$`,
  ];
}
