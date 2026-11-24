import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {preparePostgresAttachment,registerPostgresAttachment} from '../../src/lib/db/pg-repair-attachments';
import {postgresRepairPrivateRecord} from '../../src/lib/db/pg-repair-private-http';
import {attachmentBody,type StoredObject} from '../../src/lib/attachment-storage';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'',workspace=process.env.REPAID_TEST_WORKSPACE;
if(!workspace||!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native attachment database and private workspace required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',owner=randomBytes(24).toString('hex'),foreign=randomBytes(24).toString('hex'),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected,prior={mode:process.env.REPAID_ATTACHMENT_STORAGE,root:process.env.REPAID_OBJECT_DIR};let bytes:Buffer,object:StoredObject;
before(async()=>{
 process.env.REPAID_ATTACHMENT_STORAGE='filesystem';process.env.REPAID_OBJECT_DIR=fs.mkdtempSync(path.join(workspace!,'repair-attachment-'));
 bytes=await QRCode.toBuffer('Synthetic immutable attachment',{width:120});object=await preparePostgresAttachment(bytes,'image/png');
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Files one','FL1'),(2,'Files two','FL2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','attachment.owner@fixture.invalid','unused','owner',NULL),(2,'Foreign employee','attachment.foreign@fixture.invalid','unused','reception',2)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Attachment customer',1)`);await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name) VALUES(1,'Received')`);await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id) VALUES(1,'FILES-1',1,1,1,1)`);
 await applyPostgresMigrations(db,schema);for(const [id,token]of [[1,owner],[2,foreign]] as const)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();for(const [key,value]of Object.entries({REPAID_ATTACHMENT_STORAGE:prior.mode,REPAID_OBJECT_DIR:prior.root}))if(value===undefined)delete process.env[key];else process.env[key]=value;}});
it('publishes actual private bytes and records one immutable attachment across uncertain-response retries',async()=>{
 const payload={filename:'evidence.png',mime:'image/png',phase:'before'},first=await registerPostgresAttachment(db,schema,owner,1,1,payload,object,'attachment-once'),retry=await registerPostgresAttachment(db,schema,owner,1,1,payload,object,'attachment-once');assert.deepEqual(retry,first);
 assert.equal((await db.query(`SELECT id FROM ${q('repair_attachments')}`)).rowCount,1);const row=await postgresRepairPrivateRecord(db,schema,owner,1,first.id,'attachment');assert.ok('size' in row);if(row.size!==undefined){const stored=await attachmentBody(row);assert.deepEqual(Buffer.from(await new Response(stored.body).arrayBuffer()),bytes);}
 assert.equal((await db.query(`SELECT id FROM ${q('audit_logs')} WHERE action='upload' AND entity='repair_attachment'`)).rowCount,1);
 await assert.rejects(()=>registerPostgresAttachment(db,schema,owner,1,1,{...payload,filename:'changed.png'},object,'attachment-once'),status(409));
 await assert.rejects(()=>db.query(`UPDATE ${q('repair_attachments')} SET filename='overwritten.png' WHERE id=$1`,[first.id]));await assert.rejects(()=>db.query(`DELETE FROM ${q('repair_attachments')} WHERE id=$1`,[first.id]));
 await verifyPostgresMigrations(db,schema);
});
it('rejects foreign branches, spoofed MIME, corrupt objects and invalid phases without metadata writes',async()=>{
 const payload={filename:'proof.png',mime:'image/png',phase:'document'};
 await assert.rejects(()=>registerPostgresAttachment(db,schema,foreign,2,1,payload,object,'attachment-foreign'),status(404));
 await assert.rejects(()=>preparePostgresAttachment(Buffer.from('Not a PNG'),'image/png'),status(400));
 await assert.rejects(()=>registerPostgresAttachment(db,schema,owner,1,1,{...payload,phase:'unrecognized'},object,'attachment-phase'),status(400));
 await assert.rejects(()=>registerPostgresAttachment(db,schema,owner,1,1,payload,{...object,object_sha256:'a'.repeat(64)},'attachment-corrupt'),/Invalid attachment metadata/);
 assert.equal((await db.query(`SELECT id FROM ${q('repair_attachments')}`)).rowCount,1);
});
