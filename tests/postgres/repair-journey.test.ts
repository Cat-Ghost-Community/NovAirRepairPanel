import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {readPostgresRepairJourney} from '../../src/lib/db/pg-repair-journey';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native journey database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:4},()=>randomBytes(24).toString('hex')),status=(value:number)=>(error:unknown)=>(error as {status?:number}).status===value;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Journey one','J1'),(2,'Journey two','J2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Original owner','owner@journey.fixture.invalid','unused','owner',NULL),(2,'Assigned technician','tech@journey.fixture.invalid','unused','technician',1),(3,'Other branch','other@journey.fixture.invalid','unused','reception',2)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Journey customer',1)`);await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1)`);await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,color,category) VALUES(1,'Received','blue','open')`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,technician_id,created_by,created_at) VALUES(1,'JOURNEY-1',1,1,1,1,2,1,'2025-01-01 00:00:00')`);
 // Retained historical rows intentionally precede native write guards.
 await db.query(`INSERT INTO ${q('repair_notes')}(ticket_id,user_id,kind,body,created_at) SELECT 1,1,'internal','Retained note '||n,'2025-01-02 00:00:00' FROM generate_series(1,250) n`);
 await db.query(`INSERT INTO ${q('repair_notes')}(ticket_id,user_id,kind,body,created_at) VALUES(1,1,'private','OWNER_PRIVATE_EVIDENCE','2025-01-03'),(1,2,'private','TECH_PRIVATE_EVIDENCE','2025-01-03')`);
 await db.query(`INSERT INTO ${q('ticket_items')}(ticket_id,kind,name,qty,unit_price,consumed) VALUES(1,'labor','Documented labor',1,9876543,1)`);
 await applyPostgresMigrations(db,schema);for(let user=1;user<=3;user++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[user]),user,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('paginates equal-timestamp records without omissions or duplicates and retains every historical source row',async()=>{
 const before=(await db.query(`SELECT * FROM ${q('repair_notes')} ORDER BY id`)).rows,events:Awaited<ReturnType<typeof readPostgresRepairJourney>>['events']=[];let cursor:string|null=null,pages=0;
 do{const page=await readPostgresRepairJourney(db,schema,tokens[1],1,1,cursor);assert.ok(page.events.length<=200);events.push(...page.events);cursor=page.next_cursor;pages++;assert.ok(pages<=3);}while(cursor);
 assert.equal(pages,2);assert.equal(events.filter(event=>event.kind==='note').length,251);assert.equal(new Set(events.map(event=>event.key)).size,events.length);assert.equal(events[0].kind,'accept');assert.ok(events.some(event=>event.detail==='OWNER_PRIVATE_EVIDENCE'));assert.ok(!events.some(event=>event.detail==='TECH_PRIVATE_EVIDENCE'));assert.deepEqual((await db.query(`SELECT * FROM ${q('repair_notes')} ORDER BY id`)).rows,before);
});
it('enforces assigned/branch access and private authorship before projecting history, including subsequent pages',async()=>{
 const first=await readPostgresRepairJourney(db,schema,tokens[2],1,1);assert.ok(first.next_cursor);const second=await readPostgresRepairJourney(db,schema,tokens[2],1,1,first.next_cursor),encoded=JSON.stringify([...first.events,...second.events]);assert.ok(encoded.includes('TECH_PRIVATE_EVIDENCE'));assert.ok(!encoded.includes('OWNER_PRIVATE_EVIDENCE'));assert.ok(!encoded.includes('9876543'));
 await assert.rejects(()=>readPostgresRepairJourney(db,schema,tokens[3],2,1,first.next_cursor),status(404));await assert.rejects(()=>readPostgresRepairJourney(db,schema,tokens[1],1,1,Buffer.from('{}').toString('base64url')),status(400));
});
