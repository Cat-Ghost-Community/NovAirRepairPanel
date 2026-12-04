import {postgresBranchReferralStatements} from './pg-branch-referral-migration';
import {managedPermitSql} from './pg-managed-repair-guards';
import {postgresMultiRolePermissionSql} from './pg-multi-role-guards';
import {postgresRelation} from './postgres-auth';

export function postgresReferralAccessStatements(schema:string) {
 const q=(name:string)=>postgresRelation(schema,name);
 const directPermission='branch_referrals.manage';
 const eligible=(user:string,branch:string)=>`(
   ${user}.is_active=1
   AND (${user}.role='owner' OR ${user}.branch_id=${branch} AND EXISTS(
     SELECT 1 FROM ${q('user_permissions')} WHERE user_id=${user}.id AND perm='${directPermission}' AND effect='allow'))
   AND NOT EXISTS(SELECT 1 FROM ${q('user_permissions')} WHERE user_id=${user}.id AND effect='deny'
     AND perm IN ('*','branch_referrals.*','${directPermission}'))
   AND ${postgresMultiRolePermissionSql(managedPermitSql(schema,user+'.id','repairs.view'))}
 )`;
 const notice=postgresBranchReferralStatements(schema).find(sql=>sql.startsWith(`CREATE FUNCTION ${q('pg_notice_from_referral')}()`));
 const recipient=notice?.match(/WHERE u\.is_active=1 AND u\.id<>NEW\.user_id AND \([\s\S]+?(?=\s+ON CONFLICT)/)?.[0];
 if(!notice||!recipient)throw Error('Existing referral notification source changed');
 return [
  `ALTER TABLE ${q('branch_repair_referral_events')} ADD COLUMN ticket_status text`,
  `CREATE FUNCTION ${q('branch_referral_actor_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
   DECLARE acting_branch bigint;
   BEGIN
    SELECT CASE WHEN NEW.state IN ('pending','withdrawn','closed') THEN r.source_branch_id ELSE r.destination_branch_id END,s.name
    INTO acting_branch, NEW.ticket_status
    FROM ${q('branch_repair_referrals')} r JOIN ${q('repair_tickets')} t ON t.id=r.ticket_id
    JOIN ${q('repair_statuses')} s ON s.id=t.status_id WHERE r.id=NEW.referral_id;
    IF acting_branch IS NULL OR NOT EXISTS(
      SELECT 1 FROM ${q('users')} u JOIN ${q('branches')} b ON b.id=acting_branch AND b.is_active=1
      WHERE u.id=NEW.actor_id AND ${eligible('u','acting_branch')}
    ) THEN RAISE EXCEPTION 'A current owner or expressly authorized branch employee is required' USING ERRCODE='23514'; END IF;
    RETURN NEW;
   END $$`,
  `CREATE TRIGGER branch_referral_actor_guard BEFORE INSERT ON ${q('branch_repair_referral_events')}
   FOR EACH ROW EXECUTE FUNCTION ${q('branch_referral_actor_guard')}()`,
  `CREATE FUNCTION ${q('branch_referral_grant_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
   BEGIN
    IF (TG_OP<>'INSERT' AND OLD.perm='${directPermission}' OR TG_OP<>'DELETE' AND NEW.perm='${directPermission}')
      AND NOT EXISTS(SELECT 1 FROM ${q('users')}
        WHERE id=NULLIF(current_setting('repaid.branch_referral_permission_owner',true),'')::bigint AND role='owner' AND is_active=1)
    THEN RAISE EXCEPTION 'Only the current business owner can change branch referral permission' USING ERRCODE='23514'; END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
   END $$`,
  `CREATE TRIGGER branch_referral_grant_guard BEFORE INSERT OR UPDATE OR DELETE ON ${q('user_permissions')}
   FOR EACH ROW EXECUTE FUNCTION ${q('branch_referral_grant_guard')}()`,
  notice.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION').replace(recipient,`WHERE u.id<>NEW.user_id AND (
   NEW.entity='branch_referral' AND ${eligible('u','NEW.branch_id')}
   OR NEW.entity<>'branch_referral' AND (${recipient.slice('WHERE '.length)}))`),
 ];
}
