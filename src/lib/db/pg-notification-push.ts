import {createECDH,createHash,createHmac,randomUUID} from 'node:crypto';
import webPush from 'web-push';
import {HttpError} from '../http-error';
import {decryptCredential,encryptCredential} from '../secrets';
import {loadPostgresIdentityByDigest,requirePostgresIdentity,postgresSessionDigest} from './pg-app-auth';
import {acknowledgeNotificationDelivery,claimScopedNotifications,postgresNotificationVisibility,validateNotificationDelivery} from './pg-notification-delivery';
import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';
import {postgresSessionExpiry} from './pg-session-expiry';

export function notificationPushKeys(){
 const key=process.env.REPAID_ENCRYPTION_KEY;
 if(!key||!/^[a-f0-9]{64}$/i.test(key))throw Error('Notification push requires the managed encryption key');
 const curve=createECDH('prime256v1');
 for(let attempt=0;attempt<16;attempt++){
  const scalar=createHmac('sha256',Buffer.from(key,'hex')).update('repaid.webpush.vapid:'+attempt).digest();
  try{curve.setPrivateKey(scalar);return {publicKey:curve.getPublicKey().toString('base64url'),privateKey:scalar.toString('base64url')};}
  catch{/* An out-of-range scalar is replaced with the next domain-derived value. */}
 }
 throw Error('Unable to derive a Web Push key');
}

function pushSubscription(value:unknown):webPush.PushSubscription{
 if(!value||typeof value!=='object')throw new HttpError(400,'اشتراک اعلان معتبر نیست.');
 const input=value as Partial<webPush.PushSubscription>;
 let url:URL;
 try{url=new URL(input.endpoint??'');}catch{throw new HttpError(400,'نشانی سرویس اعلان معتبر نیست.');}
 const known=url.hostname==='fcm.googleapis.com'||url.hostname==='updates.push.services.mozilla.com'||url.hostname.endsWith('.notify.windows.com');
 if(!known||url.protocol!=='https:'||url.username||url.password||url.port||url.hash||url.href.length>4096)throw new HttpError(400,'سرویس اعلان پشتیبانی نمی‌شود.');
 const p256dh=input.keys?.p256dh,auth=input.keys?.auth;
 if(typeof p256dh!=='string'||typeof auth!=='string'||!/^B[A-Za-z0-9_-]{86}$/.test(p256dh)||!(/^[A-Za-z0-9_-]{22}$/).test(auth))throw new HttpError(400,'کلیدهای اشتراک اعلان معتبر نیست.');
 return {endpoint:url.href,keys:{p256dh,auth}};
}

export async function configureNotificationPush(db:PostgresDatabase,schema:string,token:string,body:Record<string,unknown>){
 const scope=await requirePostgresIdentity(db,schema,token),user=scope.session.user.id,q=(name:string)=>postgresRelation(schema,name),table=q('notification_push_subscriptions'),digest=postgresSessionDigest(token);
 if(body.action==='unsubscribe'){
  if(typeof body.endpoint!=='string'||body.endpoint.length>4096)throw new HttpError(400,'Invalid push subscription endpoint');
  const endpointHash=createHash('sha256').update(body.endpoint).digest('hex');
  await db.query(`DELETE FROM ${table} WHERE user_id=$1 AND session_token=$2 AND endpoint_hash=$3`,[user,digest,endpointHash]);return {ok:true};
 }
 if(body.action==='subscribe'){
  const sub=pushSubscription(body.subscription),endpointHash=createHash('sha256').update(sub.endpoint).digest('hex');
  await db.transaction(async()=>{
   await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[schema,'notification-push:'+endpointHash]);
   await db.query(`INSERT INTO ${table}(user_id,session_token,endpoint_hash,subscription) VALUES($1,$2,$3,$4)
    ON CONFLICT(endpoint_hash) DO UPDATE SET user_id=EXCLUDED.user_id,session_token=EXCLUDED.session_token,subscription=EXCLUDED.subscription,attempted_at=NULL`,[user,digest,endpointHash,encryptCredential(JSON.stringify(sub))]);
   await db.query(`INSERT INTO ${q('notification_delivery_state')}(user_id,baseline_id)
    VALUES($1,0) ON CONFLICT DO NOTHING`,[user]);
  });
  return {ok:true};
 }
 if(!['verify','shown'].includes(String(body.action))||typeof body.client_id!=='string'||!Array.isArray(body.ids)||!body.ids.length)throw new HttpError(400,'درخواست اعلان معتبر نیست.');
 const client=body.client_id,ids=body.ids as number[];
 validateNotificationDelivery(client,ids);
 if(!(await db.query(`SELECT 1 FROM ${table} WHERE user_id=$1 AND session_token=$2`,[user,digest])).rowCount)return {ids:[]};
 if(body.action==='shown'){
  await acknowledgeNotificationDelivery(db,schema,user,client,ids);
  return {ok:true};
 }
 const visible=postgresNotificationVisibility(schema,'$1','$2','n',scope.permissions,scope.session.user.role==='technician');
 const result=await db.query(`SELECT n.id FROM ${q('notifications')} n JOIN ${q('notification_delivery_leases')} l ON l.notification_id=n.id AND l.user_id=n.user_id
  WHERE ${visible} AND l.client_id=$3 AND n.id=ANY($4::bigint[]) AND COALESCE(n.read,0)=0 ORDER BY n.id`,[user,scope.branchId,client,ids]);
 return {ids:result.rows.map(row=>Number(row.id))};
}

export async function dispatchPostgresWebPush(db:PostgresDatabase,schema:string){
 const q=(name:string)=>postgresRelation(schema,name),table=q('notification_push_subscriptions');
 const rows=(await db.query(`SELECT p.user_id,p.session_token,p.subscription,p.endpoint_hash FROM ${table} p
  JOIN ${q('sessions')} s ON s.token=p.session_token AND s.user_id=p.user_id
  JOIN ${q('users')} u ON u.id=p.user_id AND u.is_active=1
  LEFT JOIN ${q('branches')} b ON b.id=u.branch_id
  JOIN ${q('notification_delivery_state')} baseline ON baseline.user_id=p.user_id
  WHERE (${postgresSessionExpiry('s.expires_at')})>statement_timestamp() AND (u.role IN ('owner','admin') OR b.is_active=1)
   AND EXISTS(SELECT 1 FROM ${q('notifications')} n WHERE n.user_id=p.user_id AND n.id>baseline.baseline_id AND COALESCE(n.read,0)=0 AND n.dismissed_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM ${q('notification_deliveries')} d WHERE d.user_id=p.user_id AND d.notification_id=n.id)
   AND NOT EXISTS(SELECT 1 FROM ${q('notification_delivery_leases')} l WHERE l.user_id=p.user_id AND l.notification_id=n.id AND l.expires_at>CURRENT_TIMESTAMP))
  ORDER BY p.attempted_at ASC NULLS FIRST,p.user_id,p.endpoint_hash LIMIT 12`)).rows;
 if(!rows.length)return;
 const keys=notificationPushKeys();
 await Promise.all(rows.map(async row=>{
  const identity=await loadPostgresIdentityByDigest(db,schema,String(row.session_token));
  if(!identity||String(identity.session.user.id)!==String(row.user_id))return;
  const user=identity.session.user;
  const client=randomUUID();
  const notices=await db.transaction(async()=>{
   await db.query(`UPDATE ${table} SET attempted_at=CURRENT_TIMESTAMP WHERE user_id=$1 AND session_token=$2 AND endpoint_hash=$3`,[row.user_id,row.session_token,row.endpoint_hash]);
   return claimScopedNotifications(db,schema,{...identity,branchId:['owner','admin'].includes(user.role)?null:user.branch_id},client);
  });
  if(!notices.length)return;
  try{
   const sub=pushSubscription(JSON.parse(decryptCredential(String(row.subscription))));
   await webPush.sendNotification(sub,JSON.stringify({client_id:client,ids:notices.map(notice=>notice.id)}),{
    TTL:45,timeout:5000,urgency:'normal',topic:'repaid-notification',
    vapidDetails:{subject:process.env.APP_ORIGIN!,...keys},
   });
  }catch(error){
   const status=(error as {statusCode?:number})?.statusCode;
   if(status===404||status===410)await db.query(`DELETE FROM ${table} WHERE user_id=$1 AND session_token=$2 AND subscription=$3`,[row.user_id,row.session_token,row.subscription]);
   else console.warn(JSON.stringify({event:'web_push_delivery_failed',status:typeof status==='number'?status:null}));
  }
 }));
}
