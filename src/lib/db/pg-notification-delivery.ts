import {requirePostgresIdentity,type PostgresIdentity} from './pg-app-auth';
import {postgresCompanyChatPredicate} from './pg-chat';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {hasPerm} from '../perms-shared';
import {hasPageAccess,PAGE_ACCESS_OVERRIDES,ROUTE_PERMISSIONS} from '../page-permissions';
import {HttpError} from '../http-error';

export const postgresNotificationArea = "COALESCE(substring(n.link FROM '^/([a-z-]+)(?:[/?#]|$)'), '')";

export function postgresNotificationVisibility(schema:string,user:string,branch:string,alias:'n',permissions:string[],technician:boolean){
 const q=(name:string)=>postgresRelation(schema,name);
 const areas=Object.entries(ROUTE_PERMISSIONS).filter(([area,perm])=>area!=='chat'&&hasPerm(permissions,perm)).map(([area])=>`'${area}'`);
 const accessible=areas.length?`${postgresNotificationArea} IN (${areas.join(',')})`:'FALSE';
 const path = "rtrim(substring(n.link FROM '^[^?#]+'),'/')";
 const rules = PAGE_ACCESS_OVERRIDES.map(route=>`WHEN '${route}' THEN ${hasPageAccess(permissions,route)?'TRUE':'FALSE'}`);
 const allowedLink = `CASE ${path} ${rules.join(' ')} ELSE ${accessible} END`;
 const repairScope=technician?`AND (${postgresNotificationArea}<>'repairs' OR n.link !~ '^/repairs/[0-9]+' OR EXISTS(
  SELECT 1 FROM ${q('repair_tickets')} t
  LEFT JOIN ${q('branch_repair_workflows')} w ON w.branch_id=t.branch_id
  WHERE t.id::text=substring(n.link FROM '^/repairs/([0-9]+)') AND t.branch_id=n.branch_id AND (
    ${user} IN(t.technician_id,t.technician2_id)
    OR (COALESCE(w.mode,'legacy')='legacy' AND NOT EXISTS(SELECT 1 FROM ${q('settings')} s WHERE s.key='flag:repairs.only_assigned' AND s.value='1'))
    OR (w.mode<>'legacy' AND EXISTS(SELECT 1 FROM ${q('repair_workflow_supervisors')} s WHERE s.user_id=${user} AND s.branch_id=t.branch_id))
  )))`:'';
 return `${alias}.user_id=${user} AND n.dismissed_at IS NULL AND (
  (${hasPerm(permissions,'chat.view')?'TRUE':'FALSE'} AND EXISTS(
    SELECT 1 FROM ${q('chat_conversations')} c
    JOIN ${q('chat_members')} mem ON mem.conversation_id=c.id
    LEFT JOIN ${q('chat_messages')} msg ON msg.id=n.chat_message_id AND msg.conversation_id=c.id
    WHERE n.link='/chat?c='||c.id::text AND mem.user_id=${user} AND mem.left_at IS NULL
      AND ${postgresCompanyChatPredicate(schema,user)}
      AND (n.chat_message_id IS NULL OR (msg.id IS NOT NULL AND msg.deleted_at IS NULL))
      AND (c.type='direct' OR c.history_for_new_members=1 OR msg.id>mem.joined_msg_id)))
  OR ((n.link IS NULL OR n.link='' OR ${allowedLink}) AND (${branch}::bigint IS NULL OR n.branch_id=${branch}) ${repairScope})
 )`;
}
export function validateNotificationDelivery(client:string,acknowledged:number[]){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(client)||acknowledged.length>100||acknowledged.some(id=>!Number.isSafeInteger(id)||id<=0))throw new HttpError(400,'شناسهٔ دریافت اعلان معتبر نیست.');
}
export async function acknowledgeNotificationDelivery(db:PostgresDatabase,schema:string,user:number,client:string,acknowledged:number[]){
 const q=(name:string)=>postgresRelation(schema,name);
 if(acknowledged.length)await db.query(`WITH accepted AS (
   DELETE FROM ${q('notification_delivery_leases')} WHERE user_id=$1 AND client_id=$2 AND notification_id=ANY($3::bigint[]) RETURNING user_id,notification_id
 ) INSERT INTO ${q('notification_deliveries')}(user_id,notification_id) SELECT user_id,notification_id FROM accepted ON CONFLICT DO NOTHING`,[user,client,acknowledged]);
}
export async function claimPostgresNotifications(db:PostgresDatabase,schema:string,token:string,branch:number|null,client:string,acknowledged:number[]=[]){
 validateNotificationDelivery(client,acknowledged);
 return db.transaction(async()=>claimScopedNotifications(db,schema,await requirePostgresIdentity(db,schema,token,undefined,branch),client,acknowledged));
}
export async function claimScopedNotifications(db:PostgresDatabase,schema:string,scope:PostgresIdentity&{branchId:number|null},client:string,acknowledged:number[]=[]){
 if(!db.isTransaction())throw Error('Notification claims require a transaction');
 const user=scope.session.user.id,q=(name:string)=>postgresRelation(schema,name);
 await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[schema,'notification-delivery:'+user]);
 await db.query(`INSERT INTO ${q('notification_delivery_state')}(user_id,baseline_id) VALUES($1,0) ON CONFLICT(user_id) DO NOTHING`,[user]);
 await acknowledgeNotificationDelivery(db,schema,user,client,acknowledged);
 const rows=(await db.query(`SELECT n.id,n.title,n.body,n.link FROM ${q('notifications')} n WHERE ${postgresNotificationVisibility(schema,'$1','$2','n',scope.permissions,scope.session.user.role==='technician')} AND COALESCE(n.read,0)=0
 AND n.id>(SELECT baseline_id FROM ${q('notification_delivery_state')} WHERE user_id=$1)
 AND NOT EXISTS(SELECT 1 FROM ${q('notification_deliveries')} d WHERE d.user_id=n.user_id AND d.notification_id=n.id)
 AND NOT EXISTS(SELECT 1 FROM ${q('notification_delivery_leases')} l WHERE l.user_id=n.user_id AND l.notification_id=n.id AND l.expires_at>CURRENT_TIMESTAMP AND l.client_id<>$3)
 ORDER BY n.id LIMIT 100`,[user,scope.branchId,client])).rows;
 if(rows.length)await db.query(`INSERT INTO ${q('notification_delivery_leases')}(user_id,notification_id,client_id,expires_at)
 SELECT $1,id,$2,CURRENT_TIMESTAMP+interval '45 seconds' FROM unnest($3::bigint[]) id
 ON CONFLICT(user_id,notification_id) DO UPDATE SET client_id=EXCLUDED.client_id,expires_at=EXCLUDED.expires_at`,[user,client,rows.map(row=>row.id)]);
 return rows.map(row=>({...row,id:safePostgresInteger(row.id)}));
}
