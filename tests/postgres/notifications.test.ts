import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {createECDH,randomBytes,randomUUID} from 'node:crypto';
import {createPostgresDatabase,type PostgresDatabase} from '../../src/lib/db/postgres';
import type {QueryResultRow} from 'pg';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {listPostgresNotifications,markPostgresNotifications} from '../../src/lib/db/pg-notifications';
import {claimPostgresNotifications} from '../../src/lib/db/pg-notification-delivery';
import {configureNotificationPush,dispatchPostgresWebPush,notificationPushKeys} from '../../src/lib/db/pg-notification-push';
import {PostgresTeam} from '../../src/lib/db/pg-team';
const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable PostgreSQL runner required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),other=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),t=(name:string)=>'"'+schema+'"."'+name+'"';
const owner=randomBytes(24).toString('hex'),peer=randomBytes(24).toString('hex'),staff=randomBytes(24).toString('hex'),invalid=randomBytes(24).toString('hex'),status=(n:number)=>(error:unknown)=>(error as {status?:number}).status===n;
const originalEncryptionKey=process.env.REPAID_ENCRYPTION_KEY;
before(async()=>{
 process.env.REPAID_ENCRYPTION_KEY=randomBytes(32).toString('hex');
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${t('branches')}(id,name,code) VALUES(1,'One','ONE'),(2,'Two','TWO')`);
 await db.query(`INSERT INTO ${t('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','owner@notification.invalid','not-used','owner',1),(2,'Peer','peer@notification.invalid','not-used','admin',2),(3,'Staff','staff@notification.invalid','not-used','technician',1)`);
 await db.query(`INSERT INTO ${t('users')}(id,name,email,password_hash,role,branch_id) VALUES(4,'Review','review@notification.invalid','not-used','owner',1)`);
 await db.query(`INSERT INTO ${t('users')}(id,name,email,password_hash,role,branch_id)
   VALUES(20,'Page access','page@notification.invalid','unused','accountant',1)`);
 // Legacy notifications are retained unchanged through the upgrade, including
 // recipients whose notification producers are intentionally not yet enabled.
 await db.query(`INSERT INTO ${t('notifications')}(id,user_id,title,body,branch_id) VALUES(101,1,'Legacy One','Original evidence',1),(102,1,'Legacy Two','Original evidence',2),(103,1,'Legacy Three','Original evidence',1),(201,2,'Peer private','Never exposed',2),(301,3,'Staff one','Legacy branch',1),(302,3,'Staff two','Legacy branch',2)`);
 await db.query(`INSERT INTO ${t('notifications')}(id,user_id,title,read,branch_id) VALUES(202,2,'Legacy null',NULL,2),(401,4,'Invalid historical flag',2,1)`);
 await db.query(`INSERT INTO ${t('notifications')}(id,user_id,title,link,branch_id)
   VALUES(501,20,'visible','/finance',1),(502,20,'hidden','/payroll?period=current#details',1)`);
 const original=(await db.query(`SELECT * FROM ${t('notifications')} ORDER BY id`)).rows;
 await applyPostgresMigrations(db,schema);assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
 const retained=(await db.query(`SELECT * FROM ${t('notifications')} ORDER BY id`)).rows;
 assert.deepEqual(retained.map(row=>Object.fromEntries(Object.keys(original[0]).map(key=>[key,row[key]]))),original);
 assert(retained.every(row=>row.chat_message_id===null),'Upgrade must not invent historical chat-message links');
 for(const [token,id]of [[owner,1],[peer,2],[staff,3],[invalid,4]] as const)await db.query(`INSERT INTO ${t('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{
 await other.close();await db.close();
 if(originalEncryptionKey===undefined)delete process.env.REPAID_ENCRYPTION_KEY;else process.env.REPAID_ENCRYPTION_KEY=originalEncryptionKey;
}});
it('paginates own notifications in a consistent scoped snapshot; manager sees no peer data',async()=>{
 const first=await listPostgresNotifications(db,schema,owner,null,1,2),second=await listPostgresNotifications(db,schema,owner,null,2,2);
 assert.deepEqual(first.notifications.map(row=>row.id),[103,102]);assert.equal(first.hasMore,true);assert.equal(first.unread,3);assert.deepEqual(second.notifications.map(row=>row.id),[101]);assert.equal(second.hasMore,false);
 assert.deepEqual((await listPostgresNotifications(db,schema,owner,2)).notifications.map(row=>row.id),[102]);
 assert.deepEqual((await listPostgresNotifications(db,schema,staff,null)).notifications.map(row=>row.id),[301]);
 await assert.rejects(()=>listPostgresNotifications(db,schema,staff,2),status(403));await assert.rejects(()=>listPostgresNotifications(db,schema,'invalid',null),status(401));await assert.rejects(()=>listPostgresNotifications(db,schema,owner,null,0),status(400));
});
it('marks once across independent pools and binds nonce to action/id/scope',async()=>{
 const args=[schema,owner,null,'notification-concurrent',{action:'mark_read',id:101}] as const;
 const [one,two]=await Promise.all([markPostgresNotifications(db,...args),markPostgresNotifications(other,...args)]);assert.deepEqual(one,{ok:true,updated:1});assert.deepEqual(two,one);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${t('pg_notification_operations')} WHERE operation_key=$1`,[args[3]])).rows[0].n,'1');
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${t('audit_logs')} WHERE entity='notification' AND entity_id=101`)).rows[0].n,'1');
 await assert.rejects(()=>markPostgresNotifications(db,schema,owner,1,args[3],{action:'mark_read',id:101}),status(409));
 await assert.rejects(()=>markPostgresNotifications(db,schema,owner,null,args[3],{action:'mark_read',id:102}),status(409));
 await assert.rejects(()=>markPostgresNotifications(db,schema,owner,null,'notification-peer-denied',{action:'mark_read',id:201}),status(404));
});
it('preserves recipient/branch/content/history and keeps v4 insertion restrictions',async()=>{
 for(const sql of [`UPDATE ${t('notifications')} SET user_id=2,read=1 WHERE id=102`,`UPDATE ${t('notifications')} SET branch_id=1,read=1 WHERE id=102`,`UPDATE ${t('notifications')} SET body='tamper',read=1 WHERE id=102`,`UPDATE ${t('notifications')} SET read=0 WHERE id=101`,`DELETE FROM ${t('notifications')} WHERE id=102`,`TRUNCATE ${t('notifications')}`,`DELETE FROM ${t('pg_notification_operations')}`,`TRUNCATE ${t('pg_notification_operations')}`])await assert.rejects(()=>db.query(sql));
 await assert.rejects(()=>db.query(`INSERT INTO ${t('notifications')}(user_id,title,link,branch_id) VALUES(3,'موجودی کم','/parts/1',1)`));
 await db.query(`INSERT INTO ${t('notifications')}(id,user_id,title,link,branch_id) VALUES(104,1,'موجودی کم','/parts/1',1)`);
 assert.equal((await db.query(`SELECT body FROM ${t('notifications')} WHERE id=102`)).rows[0].body,'Original evidence');
});
it('rolls read state, operation receipt and audit back on failure then safely retries',async()=>{
 await db.query(`CREATE FUNCTION ${t('notification_fail_audit')}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.entity='notification' THEN RAISE EXCEPTION 'Injected audit failure'; END IF; RETURN NEW; END$$`);
 await db.query(`CREATE TRIGGER notification_fail_audit BEFORE INSERT ON ${t('audit_logs')} FOR EACH ROW EXECUTE FUNCTION ${t('notification_fail_audit')}()`);
 try{await assert.rejects(()=>markPostgresNotifications(db,schema,owner,2,'notification-failure-retry',{action:'mark_read',id:102}));}finally{await db.query(`DROP TRIGGER notification_fail_audit ON ${t('audit_logs')}`);}
 assert.equal((await db.query(`SELECT read FROM ${t('notifications')} WHERE id=102`)).rows[0].read,'0');assert.equal((await db.query(`SELECT COUNT(*) n FROM ${t('pg_notification_operations')} WHERE operation_key='notification-failure-retry'`)).rows[0].n,'0');
 assert.deepEqual(await markPostgresNotifications(db,schema,owner,2,'notification-failure-retry',{action:'mark_read',id:102}),{ok:true,updated:1});
});
it('reauthorizes transferred staff on nonce replay and does not mark another branch',async()=>{
 await markPostgresNotifications(db,schema,staff,1,'notification-staff-transfer',{action:'mark_read',id:301});
 await db.query(`UPDATE ${t('users')} SET branch_id=2 WHERE id=3`);
 await assert.rejects(()=>markPostgresNotifications(db,schema,staff,1,'notification-staff-transfer',{action:'mark_read',id:301}),status(403));
 await assert.rejects(()=>markPostgresNotifications(db,schema,staff,2,'notification-staff-transfer',{action:'mark_read',id:302}),status(409));
 assert.equal((await db.query(`SELECT read FROM ${t('notifications')} WHERE id=302`)).rows[0].read,'0');
 await assert.rejects(()=>markPostgresNotifications(db,schema,staff,2,'notification-cross-read',{action:'mark_read',id:103}),status(404));
});
it('marks only own selected branch/all-company scope and retains exact replay outcome',async()=>{
 const saved=await markPostgresNotifications(db,schema,owner,1,'notification-mark-all-one',{action:'mark_all_read'});assert.deepEqual(saved,{ok:true,updated:2});
 assert.deepEqual(await markPostgresNotifications(db,schema,owner,1,'notification-mark-all-one',{action:'mark_all_read'}),saved);
 assert.equal((await listPostgresNotifications(db,schema,peer,null)).unread,2);assert.equal((await listPostgresNotifications(db,schema,owner,null)).unread,0);
 await assert.rejects(()=>markPostgresNotifications(db,schema,owner,null,'notification-invalid-action',{action:'anything'}),status(400));
 await assert.rejects(()=>markPostgresNotifications(db,schema,owner,null,'notification-invalid-id',{action:'mark_read',id:0}),status(400));
 assert.deepEqual(await markPostgresNotifications(db,schema,owner,null,'notification-company-all',{action:'mark_all_read'}),{ok:true,updated:0});
});
it('explicitly marks legacy NULL flags and blocks invalid historical scalar states',async()=>{
 const before=await listPostgresNotifications(db,schema,peer,2);assert.equal(before.notifications.find(row=>row.id===202)?.read,0);
 assert.deepEqual(await markPostgresNotifications(db,schema,peer,2,'notification-legacy-null',{action:'mark_read',id:202}),{ok:true,updated:1});
 assert.equal((await listPostgresNotifications(db,schema,peer,2)).unread,1);
 await assert.rejects(()=>listPostgresNotifications(db,schema,invalid,null),status(409));await assert.rejects(()=>markPostgresNotifications(db,schema,invalid,1,'notification-invalid-flag',{action:'mark_read',id:401}),status(409));
 assert.equal((await db.query(`SELECT read FROM ${t('notifications')} WHERE id=401`)).rows[0].read,'2');
});
it('routes area events to permitted users, claims once across tabs and clears only viewed items',async()=>{
 const reception=randomBytes(24).toString('hex'),foreign=randomBytes(24).toString('hex');
 await db.query(`INSERT INTO ${t('users')}(id,name,email,password_hash,role,branch_id)
   VALUES(5,'Reception','desk@notification.invalid','not-used','reception',1),(6,'Remote','remote@notification.invalid','not-used','reception',2)`);
 for(const [token,id] of [[reception,5],[foreign,6]] as const)await db.query(`INSERT INTO ${t('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),id,new Date(Date.now()+3600000).toISOString()]);
 const client=randomUUID(),parallelClient=randomUUID();
 assert.deepEqual(await claimPostgresNotifications(db,schema,reception,1,client),[]);
 const record=async(id:number)=> (await db.query(`INSERT INTO ${t('audit_logs')}(user_id,branch_id,action,entity,entity_id) VALUES(1,1,'create','complaint',$1) RETURNING id`,[id])).rows[0].id;
 const first=await record(11),second=await record(12);
 const items=(await listPostgresNotifications(db,schema,reception,1,1,30,'unread','complaints'));
 assert.equal(items.notifications.length,2);
 assert.deepEqual(new Set(items.notifications.map(item=>item.body)),new Set(['شناسهٔ رکورد: ۱۱','شناسهٔ رکورد: ۱۲']));
 assert.deepEqual(items.sections,[{area:'complaints',unread:2,read:0}]);
 assert.equal((await listPostgresNotifications(db,schema,foreign,2)).unread,0);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${t('notifications')} WHERE source_audit_id IN ($1,$2) AND user_id IN(1,3,6)`,[first,second])).rows[0].n,'0');
 const claims=await Promise.all([claimPostgresNotifications(db,schema,reception,1,client),claimPostgresNotifications(other,schema,reception,1,parallelClient)]);
 assert.deepEqual(claims.flat().map(row=>row.id).sort(),items.notifications.map(row=>row.id).sort());
 const winner=claims[0].length?client:parallelClient,loser=winner===client?parallelClient:client;
 assert.equal((await claimPostgresNotifications(db,schema,reception,1,winner)).length,2);
 assert.deepEqual(await claimPostgresNotifications(db,schema,reception,1,loser,items.notifications.map(item=>item.id)),[]);
 assert.deepEqual(await claimPostgresNotifications(db,schema,reception,1,winner,items.notifications.map(item=>item.id)),[]);
 assert.deepEqual(await claimPostgresNotifications(db,schema,reception,1,loser),[]);
 const id=items.notifications[0].id;
 await markPostgresNotifications(db,schema,reception,1,'notification-area-read',{action:'mark_read',id});
 assert.equal((await listPostgresNotifications(db,schema,reception,1,1,30,'read','complaints')).notifications[0].id,id);
 assert.deepEqual(await markPostgresNotifications(db,schema,reception,1,'notification-area-clear',{action:'clear_read'}),{ok:true,updated:1});
 assert.equal((await listPostgresNotifications(db,schema,reception,1)).unread,1);
 assert.ok((await db.query(`SELECT dismissed_at FROM ${t('notifications')} WHERE id=$1`,[id])).rows[0].dismissed_at);
 await db.query(`INSERT INTO ${t('user_permissions')}(user_id,perm,effect) VALUES(5,'complaints.view','deny')`);
 const denied=await record(13);
 assert.equal((await listPostgresNotifications(db,schema,reception,1)).unread,0);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${t('notifications')} WHERE source_audit_id=$1 AND user_id=5`,[denied])).rows[0].n,'0');
});
it('filters notices by the destination page permission across history, claims and bulk read',async()=>{
 const user=randomBytes(24).toString('hex');
 await db.query(`INSERT INTO ${t('sessions')}(token,user_id,expires_at) VALUES($1,20,$2)`,[postgresSessionDigest(user),new Date(Date.now()+3600000).toISOString()]);
 assert.deepEqual((await listPostgresNotifications(db,schema,user,1)).notifications.map(item=>item.title),['visible']);
 assert.deepEqual((await claimPostgresNotifications(db,schema,user,1,randomUUID())).map(item=>item.id),[501]);
 assert.deepEqual(await markPostgresNotifications(db,schema,user,1,'route-permissions-bulk',{action:'mark_all_read'}),{ok:true,updated:1});
 await db.query(`INSERT INTO ${t('user_permissions')}(user_id,perm,effect) VALUES(20,'team.view','allow')`);
 assert.deepEqual((await listPostgresNotifications(db,schema,user,1,1,30,'unread')).notifications.map(item=>item.title),['hidden']);
});
it('routes an additional role notification once and respects current visibility after revocation',async()=>{
 const team=new PostgresTeam(db,schema),token=randomBytes(24).toString('hex'),id=7;
 await db.query(`INSERT INTO ${t('users')}(id,name,email,password_hash,role,branch_id)
  VALUES($1,'Inventory technician','inventory.tech@notification.invalid','not-used','technician',1)`,[id]);
 await db.query(`INSERT INTO ${t('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),id,new Date(Date.now()+3600000).toISOString()]);
 const record=async()=> (await db.query(`INSERT INTO ${t('audit_logs')}(user_id,branch_id,action,entity,entity_id)
  VALUES(1,1,'send','purchase_order',71) RETURNING id`)).rows[0].id;
 const count=async(source:string)=> (await db.query(`SELECT count(*) n FROM ${t('notifications')} WHERE source_audit_id=$1 AND user_id=$2`,[source,id])).rows[0].n;
 assert.equal(await count(await record()),'0');
 await team.patch(owner,id,{roles:['technician','inventory'],expected_role_revision:0},'notice-grant-inventory-role');
 const source=await record();
 assert.equal(await count(source),'1');
 assert.equal((await listPostgresNotifications(db,schema,token,1,1,30,'unread','purchase-orders')).notifications.length,1);
 await team.patch(owner,id,{roles:['technician'],expected_role_revision:1},'notice-revoke-inventory-role');
 assert.equal(await count(await record()),'0');
 assert.equal(await count(source),'1');
 assert.equal((await listPostgresNotifications(db,schema,token,1,1,30,'unread','purchase-orders')).notifications.length,0);
});
it('uses the scoped chronological index on a larger measured collection without forcing the planner',async()=>{
 await db.query(`INSERT INTO ${t('notifications')}(user_id,branch_id,title,body,link) SELECT CASE WHEN n%100=0 THEN 1 ELSE 2 END,CASE WHEN n%100=0 THEN 1 ELSE 2 END,'موجودی کم','Synthetic query-plan alert','/parts/1' FROM generate_series(1,10000) n`);
 await db.query(`ANALYZE ${t('notifications')}`);
 const result=(await db.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT * FROM ${t('notifications')} WHERE user_id=$1 AND ($2::bigint IS NULL OR branch_id=$2) ORDER BY created_at DESC NULLS LAST,id DESC LIMIT 31 OFFSET 0`,[1,1])).rows[0]['QUERY PLAN'];
 assert.ok(Number.isFinite(result[0]?.['Execution Time']));
 const usesIndex=(value:unknown):boolean=>{if(!value||typeof value!=='object')return false;const row=value as Record<string,unknown>;return row['Index Name']==='pg_notifications_recipient_page'||Object.values(row).some(usesIndex);};
 // A short recipient history may correctly prefer the existing branch/user
 // index plus a small sort. Exercise a long history before requiring the new
 // ordered-page index; never disable sequential scans or other valid plans.
 await db.query(`INSERT INTO ${t('notifications')}(user_id,branch_id,title,body,link) SELECT 1,1,'موجودی کم','Synthetic long recipient history','/parts/1' FROM generate_series(1,10000)`);
 await db.query(`ANALYZE ${t('notifications')}`);
 const history=(await db.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT * FROM ${t('notifications')} WHERE user_id=$1 AND ($2::bigint IS NULL OR branch_id=$2) ORDER BY created_at DESC NULLS LAST,id DESC LIMIT 31 OFFSET 0`,[1,1])).rows[0]['QUERY PLAN'];
 assert.equal(usesIndex(history),true);
 const page=await listPostgresNotifications(db,schema,owner,1,1,30);assert.equal(page.notifications.length,30);assert.equal(page.hasMore,true);assert.equal(page.notifications.every(row=>row.user_id===1&&row.branch_id===1),true);

});
it('delivers the first unread notice and keeps two browser subscriptions independently',async()=>{
 const token=randomBytes(24).toString('hex'),otherToken=randomBytes(24).toString('hex'),session=postgresSessionDigest(token),client=randomUUID(),deviceUser=8;
 await db.query(`INSERT INTO ${t('users')}(id,name,email,password_hash,role,branch_id) VALUES($1,'Push reviewer','push@notification.invalid','unused','admin',2)`,[deviceUser]);
 for(const digest of [session,postgresSessionDigest(otherToken)])await db.query(`INSERT INTO ${t('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[digest,deviceUser,new Date(Date.now()+3600000).toISOString()]);
 const keys=notificationPushKeys();
 assert.deepEqual(keys,notificationPushKeys());
 const browser=createECDH('prime256v1');
 const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/synthetic-test-subscription',keys:{p256dh:browser.generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url')}};
 await assert.rejects(()=>configureNotificationPush(db,schema,token,{action:'subscribe',subscription:{...subscription,endpoint:'http://127.0.0.1:55433'}}),status(400));
 const id=Number((await db.query(`INSERT INTO ${t('notifications')}(user_id,branch_id,title,link) VALUES($1,2,'موجودی کم','/parts/1') RETURNING id`,[deviceUser])).rows[0].id);
 assert.deepEqual((await claimPostgresNotifications(db,schema,token,2,client)).map(row=>row.id),[id]);
 assert.deepEqual(await configureNotificationPush(db,schema,token,{action:'subscribe',subscription}),{ok:true});
 const second={...subscription,endpoint:subscription.endpoint+'-second'};
 await configureNotificationPush(db,schema,otherToken,{action:'subscribe',subscription:second});
 assert.equal((await db.query(`SELECT count(*) n FROM ${t('notification_push_subscriptions')} WHERE user_id=$1`,[deviceUser])).rows[0].n,'2');
 assert.deepEqual(await configureNotificationPush(db,schema,peer,{action:'verify',client_id:client,ids:[id]}),{ids:[]});
 assert.deepEqual(await configureNotificationPush(db,schema,token,{action:'verify',client_id:client,ids:[id]}),{ids:[id]});
 assert.deepEqual(await configureNotificationPush(db,schema,token,{action:'shown',client_id:client,ids:[id]}),{ok:true});
 assert.deepEqual(await claimPostgresNotifications(db,schema,token,2,client),[]);
 await configureNotificationPush(db,schema,otherToken,{action:'unsubscribe',endpoint:second.endpoint});
 assert.equal((await db.query(`SELECT count(*) n FROM ${t('notification_push_subscriptions')} WHERE user_id=$1`,[deviceUser])).rows[0].n,'1');
 await db.query(`DELETE FROM ${t('sessions')} WHERE token=$1`,[session]);
 assert.equal((await db.query(`SELECT 1 FROM ${t('notification_push_subscriptions')} WHERE user_id=$1`,[deviceUser])).rowCount,0);
});
it('keeps stale inactive subscriptions out of the web push batch',async()=>{
 const inactive=randomBytes(24).toString('hex'),id=21;
 await db.query(`INSERT INTO ${t('users')}(id,name,email,password_hash,role,branch_id)
   VALUES($1,'Inactive reviewer','inactive.push@notification.invalid','unused','admin',2)`,[id]);
 await db.query(`INSERT INTO ${t('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(inactive),id,new Date(Date.now()+3600000).toISOString()]);
 const keys={p256dh:createECDH('prime256v1').generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url')};
 for (const [token,endpoint] of [[inactive,'inactive'],[peer,'active']]) {
  await configureNotificationPush(db,schema,token,{action:'subscribe',subscription:{endpoint:'https://fcm.googleapis.com/fcm/send/synthetic-'+endpoint,keys}});
 }
 await db.query(`INSERT INTO ${t('notifications')}(user_id,branch_id,title,link)
   VALUES($1,2,'موجودی کم','/parts/1'),(2,2,'موجودی کم','/parts/1')`,[id]);
 await db.query(`UPDATE ${t('users')} SET is_active=0 WHERE id=$1`,[id]);
 assert.equal((await db.query(`SELECT 1 FROM ${t('notification_push_subscriptions')} WHERE user_id=$1`,[id])).rowCount,1);
 const candidates:number[]=[];
 const noProvider:PostgresDatabase={...db,query:async <Row extends QueryResultRow=QueryResultRow>(sql:string,params?:unknown[])=>{
  const result=await db.query<Row>(sql,params);
  if (!sql.startsWith('SELECT p.user_id,p.session_token,p.subscription,p.endpoint_hash')) return result;
  candidates.push(...result.rows.map(row=>Number(row.user_id)));
  return {...result,rows:[],rowCount:0};
 }};
 await dispatchPostgresWebPush(noProvider,schema);
 assert.deepEqual(candidates,[2]);
});
