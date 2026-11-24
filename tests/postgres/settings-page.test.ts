import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresRelation} from '../../src/lib/db/postgres-auth';
import {readPostgresSettingsPage} from '../../src/lib/db/pg-settings-page';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native settings-page database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(table:string)=>postgresRelation(schema,table),tokens=Array.from({length:5},()=>randomBytes(24).toString('hex'));
const status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code,is_active) VALUES(1,'Settings local','SP1',1),(2,'Settings foreign','SP2',1),(3,'Closed branch','SP3',0)`);
 for(const [id,role]of [[1,'owner'],[2,'manager'],[3,'technician'],[4,'technician']])await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES($1,$2,$3,'unused',$4,1)`,[id,'Settings '+id,'settings-page'+id+'@fixture.invalid',role]);
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(3,'settings.view','allow'),(4,'settings.view','allow'),(4,'repairs.view','deny')`);
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('business_name','Actual settings workshop'),('currency_unit','rial'),('sms_api_key','private-gateway-fixture'),('sms_webhook_url','https://gateway.invalid/private-fixture'),('chat.max_file_mb','7'),('print_footer','Actual document footer'),('flag:repairs.only_assigned','1')`);
 await db.query(`INSERT INTO ${q('services')}(id,name,price,is_active) VALUES(1,'Active service',50,1),(2,'Archived service',20,0)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Local surname',1),(2,'Foreign surname',2)`);
 await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1),(2,2,'mobile',2)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,color,category,allowed_next,notify_customer,sla_hours) VALUES(1,'New','#123456','open','["Diagnosing"]',1,24),(2,'Diagnosing','#654321','active','[]',0,NULL)`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,customer_id,device_id,branch_id,status_id,technician_id,technician2_id) VALUES(1,'SETTINGS-MINE',1,1,1,1,3,NULL),(2,'SETTINGS-HELPER',1,1,1,1,4,3),(3,'SETTINGS-OTHER',1,1,1,1,4,NULL),(4,'SETTINGS-FOREIGN',2,2,2,1,4,NULL)`);
 await applyPostgresMigrations(db,schema);
 for(let id=1;id<=4;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('loads actual settings, print values, catalog and current company counts without exposing the gateway key',async()=>{
 const view=await readPostgresSettingsPage(db,schema,tokens[1]);
 assert.equal(view.values.business_name,'Actual settings workshop');assert.equal(view.values.currency_unit,'rial');assert.equal(view.values.ticket_prefix,'R');assert.equal(view.values.invoice_prefix,'INV-');
 assert.equal(view.chat.max_file_mb,'7');assert.equal(view.branchCount,2);assert.equal(view.serviceCount,1);assert.equal(view.flagCount,1);assert.equal(view.statusCounts?.New,4);assert.equal(view.canEdit,true);assert.equal(view.canAccessFlags,true);
 assert.equal(view.sms.keyConfigured,true);assert.equal(view.sms.values.sms_webhook_url,'https://gateway.invalid/private-fixture');assert(!JSON.stringify(view).includes('private-gateway-fixture'));assert(view.deviceTypes.length>0);
 assert.equal(view.printValues.print_footer,'Actual document footer');
 assert.deepEqual(view.statuses[0],{id:1,name:'New',color:'#123456',category:'open',allowed_next:['Diagnosing'],notify:true,sla:24});
});
it('honors the branch cookie only for senior roles and excludes private gateway configuration for staff',async()=>{
 const senior=await readPostgresSettingsPage(db,schema,tokens[1],'2');assert.equal(senior.branchCount,1);assert.equal(senior.branches[0].id,2);assert.equal(senior.statusCounts?.New,1);
 const local=await readPostgresSettingsPage(db,schema,tokens[2],'2');assert.equal(local.branches[0].id,1);assert.equal(local.statusCounts?.New,3);assert.equal(local.canEdit,false);assert.equal(local.sms.keyConfigured,false);assert(!JSON.stringify(local).includes('private-fixture'));
 const stale=await readPostgresSettingsPage(db,schema,tokens[1],'3');assert.equal(stale.branchCount,2);
});
it('keeps assigned-only counts scoped to primary/helper work and distinguishes denied counts from zero',async()=>{
 const assigned=await readPostgresSettingsPage(db,schema,tokens[3],'2');assert.equal(assigned.statusCounts?.New,2);assert.equal(assigned.statusCounts?.Diagnosing,0);assert.equal(assigned.canEdit,false);
 const hidden=await readPostgresSettingsPage(db,schema,tokens[4]);assert.equal(hidden.statusCounts,null);
});
it('reauthorizes expired sessions and explicit settings denies on every read',async()=>{
 await assert.rejects(()=>readPostgresSettingsPage(db,schema,undefined),status(401));
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'settings.view','deny')`);
 try{await assert.rejects(()=>readPostgresSettingsPage(db,schema,tokens[2]),status(403));}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=2 AND perm='settings.view'`);}
 await db.query(`UPDATE ${q('sessions')} SET expires_at='2000-01-01T00:00:00Z' WHERE user_id=4`);await assert.rejects(()=>readPostgresSettingsPage(db,schema,tokens[4]),status(401));
});
