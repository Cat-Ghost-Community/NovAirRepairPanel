import {postgresRelation} from './postgres-auth';
import {postgresRepairTransferOverrides} from './pg-repair-transfer-guards';

// Frozen M44 routing defaults. Current personal grants and denies apply at
// delivery time, and all reads recheck the destination's current permission.
const events = [
  ['appointment','create','appointments','نوبت تازه ثبت شد','appointments.view','owner,admin,manager,reception'],
  ['complaint','create','complaints','شکایت تازه ثبت شد','complaints.view','owner,admin,manager,reception'],
  ['purchase_order','send','purchase-orders','سفارش خرید ارسال شد','purchasing.view','owner,admin,manager,inventory,accountant'],
  ['purchase_order','receive','purchase-orders','کالا برای سفارش خرید دریافت شد','purchasing.view','owner,admin,manager,inventory,accountant'],
  ['invoice','confirm','invoices','فاکتور تأیید شد','invoices.view','owner,admin,manager,reception,accountant,sales'],
  ['invoice','cancel','invoices','فاکتور لغو شد','invoices.view','owner,admin,manager,reception,accountant,sales'],
  ['payment','refund','payments','بازپرداخت ثبت شد','payments.view','owner,admin,manager,reception,accountant,sales'],
  ['expense','create','expenses','هزینه تازه ثبت شد','expenses.view','owner,admin,manager,accountant'],
  ['inventory_transfer','transfer','parts','انتقال موجودی ثبت شد','inventory.view','owner,admin,manager,inventory'],
  ['warranty_claim','create','warranty','درخواست گارانتی ثبت شد','warranty.view','owner,admin,manager,reception,technician'],
  ['accounting_opening','propose','finance','ماندهٔ افتتاحیه برای بررسی ثبت شد','finance.view','owner,admin,accountant'],
  ['financial_correction','propose','finance','اصلاح مالی برای بررسی ثبت شد','finance.view','owner,admin,accountant'],
] as const;

export function postgresAuditNotificationRouter(schema:string) {
  const previous=postgresRepairTransferOverrides(schema).pg_repair_assignment_notification_router;
  return `BEGIN
    IF NEW.source_audit_id IS NOT NULL THEN
      IF pg_trigger_depth()<2 OR NEW.read IS DISTINCT FROM 0::bigint OR NEW.dismissed_at IS NOT NULL
         OR NEW.chat_message_id IS NOT NULL OR NEW.managed_event_id IS NOT NULL OR NEW.native_transfer_id IS NOT NULL
         OR NOT EXISTS(SELECT 1 FROM ${postgresRelation(schema,'audit_logs')} a WHERE a.id=NEW.source_audit_id AND a.branch_id=NEW.branch_id)
      THEN RAISE EXCEPTION 'Area notices require a scoped audit source' USING ERRCODE='23514'; END IF;
      RETURN NEW;
    END IF;
    ${previous};
  END`;
}

export function postgresNotificationInboxStatements(schema:string) {
  const q = (name:string) => postgresRelation(schema,name);
  const rules=events.map(event=>'('+event.map(value=>"'"+value.replaceAll("'","''")+"'").join(',')+')').join(',\n');
  return [
    `ALTER TABLE ${q('notifications')} ADD COLUMN dismissed_at timestamptz CHECK(dismissed_at IS NULL OR read IS NOT DISTINCT FROM 1::bigint)`,
    `ALTER TABLE ${q('notifications')} ADD COLUMN source_audit_id bigint REFERENCES ${q('audit_logs')}(id)`,
    `CREATE UNIQUE INDEX pg_notifications_audit_recipient ON ${q('notifications')}(source_audit_id,user_id) WHERE source_audit_id IS NOT NULL`,
    `CREATE INDEX pg_notifications_active_recipient ON ${q('notifications')}(user_id,created_at DESC NULLS LAST,id DESC) WHERE dismissed_at IS NULL`,
    `CREATE OR REPLACE FUNCTION ${q('pg_notification_read_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
      BEGIN
        IF TG_OP='UPDATE' AND (to_jsonb(NEW)-'read'-'dismissed_at')=(to_jsonb(OLD)-'read'-'dismissed_at') THEN
          IF OLD.dismissed_at IS NULL AND NEW.dismissed_at IS NOT NULL AND OLD.read=1 AND NEW.read=1 THEN RETURN NEW; END IF;
          IF NEW.dismissed_at IS NULL AND OLD.dismissed_at IS NULL AND NEW.read=1 AND COALESCE(OLD.read,0) IN (0,1) THEN RETURN NEW; END IF;
        END IF;
        RAISE EXCEPTION 'Notification history permits only reading or dismissing a read notice' USING ERRCODE='23514';
      END$guard$`,
    `CREATE OR REPLACE FUNCTION ${q('pg_repair_assignment_notification_router')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$${postgresAuditNotificationRouter(schema)}$guard$`,
    `CREATE FUNCTION ${q('pg_notice_from_audit')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
      DECLARE rule record;
      BEGIN
        IF NEW.branch_id IS NULL OR NEW.entity_id IS NULL OR NEW.entity_id<=0 THEN RETURN NEW; END IF;
        SELECT area,title,permission,roles INTO rule
        FROM (VALUES ${rules}) rules(entity,action,area,title,permission,roles)
        WHERE entity=NEW.entity AND action=NEW.action;
        IF NOT FOUND THEN RETURN NEW; END IF;
        INSERT INTO ${q('notifications')}(user_id,branch_id,title,body,link,read,priority,source_audit_id)
          SELECT u.id,NEW.branch_id,rule.title,'شناسهٔ رکورد: '||translate(NEW.entity_id::text,'0123456789','۰۱۲۳۴۵۶۷۸۹'),
            '/'||rule.area||CASE WHEN rule.area IN ('invoices','purchase-orders') THEN '/'||NEW.entity_id::text ELSE '' END,0,'normal',NEW.id
          FROM ${q('users')} u
          WHERE u.is_active=1 AND u.id IS DISTINCT FROM NEW.user_id
            AND (u.branch_id=NEW.branch_id OR u.role IN ('owner','admin'))
            AND (u.role=ANY(string_to_array(rule.roles,',')) OR EXISTS(
              SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='allow'
                AND p.perm IN ('*',split_part(rule.permission,'.',1)||'.*',rule.permission)))
            AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} p WHERE p.user_id=u.id AND p.effect='deny'
                AND p.perm IN ('*',split_part(rule.permission,'.',1)||'.*',rule.permission))
          ON CONFLICT(source_audit_id,user_id) WHERE source_audit_id IS NOT NULL DO NOTHING;
        RETURN NEW;
      END$guard$`,
    `CREATE TRIGGER pg_notice_from_audit AFTER INSERT ON ${q('audit_logs')} FOR EACH ROW EXECUTE FUNCTION ${q('pg_notice_from_audit')}()`,
  ];
}
