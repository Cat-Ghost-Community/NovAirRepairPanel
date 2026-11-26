import {requirePostgresIdentity} from './pg-app-auth';
import {postgresCompanyChatPredicate} from './pg-chat';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {hasPerm} from '../perms-shared';
import {ROUTE_PERMISSIONS} from '../page-permissions';

export const postgresNotificationArea = "COALESCE(substring(n.link FROM '^/([a-z-]+)(?:[/?#]|$)'), '')";

export function postgresNotificationVisibility(schema:string,user:string,branch:string,alias:'n',permissions:string[],technician:boolean){
 const q=(name:string)=>postgresRelation(schema,name);
 const areas=Object.entries(ROUTE_PERMISSIONS).filter(([area,perm])=>area!=='chat'&&hasPerm(permissions,perm)).map(([area])=>`'${area}'`);
 const accessible=areas.length?`${postgresNotificationArea} IN (${areas.join(',')})`:'FALSE';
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
  OR ((n.link IS NULL OR n.link='' OR ${accessible}) AND (${branch}::bigint IS NULL OR n.branch_id=${branch}) ${repairScope})
 )`;
}
export async function claimPostgresNotifications(db:PostgresDatabase,schema:string,token:string,branch:number|null){return db.transaction(async()=>{
 const scope=await requirePostgresIdentity(db,schema,token,undefined,branch),user=scope.session.user.id,q=(name:string)=>postgresRelation(schema,name);
 await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[schema,'notification-delivery:'+user]);
 const start=await db.query(`INSERT INTO ${q('notification_delivery_state')}(user_id,baseline_id) SELECT $1,COALESCE(MAX(id),0) FROM ${q('notifications')} WHERE user_id=$1 ON CONFLICT(user_id) DO NOTHING RETURNING user_id`,[user]);
 if(start.rowCount)return [];
 const rows=(await db.query(`SELECT n.id,n.title,n.body,n.link FROM ${q('notifications')} n WHERE ${postgresNotificationVisibility(schema,'$1','$2','n',scope.permissions,scope.session.user.role==='technician')} AND COALESCE(n.read,0)=0
 AND n.id>(SELECT baseline_id FROM ${q('notification_delivery_state')} WHERE user_id=$1)
 AND NOT EXISTS(SELECT 1 FROM ${q('notification_deliveries')} d WHERE d.user_id=n.user_id AND d.notification_id=n.id) ORDER BY n.id LIMIT 100`,[user,scope.branchId])).rows;
 for(const row of rows)await db.query(`INSERT INTO ${q('notification_deliveries')}(user_id,notification_id) VALUES($1,$2)`,[user,row.id]);
 return rows.map(row=>({...row,id:safePostgresInteger(row.id)}));
});}
