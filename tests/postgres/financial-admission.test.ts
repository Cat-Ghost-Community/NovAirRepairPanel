import {after,before,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {lockPostgresFinancialExclusive,lockPostgresFinancialShared} from '../../src/lib/db/pg-financial-admission';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable financial admission database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true,statementTimeoutMs:300000}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex');
before(async()=>{await applyPostgresMigrations(db,schema);});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
async function exclusiveAvailable(){return peer.transaction(async()=>Boolean((await peer.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,19204400)) acquired',[schema])).rows[0].acquired));}
it('admits simultaneous ordinary writers while excluding cutover until their actual transactions commit',async()=>{
 await db.transaction(async()=>{
  await lockPostgresFinancialShared(db,schema);
  await peer.transaction(async()=>{await lockPostgresFinancialShared(peer,schema);});
  assert.equal(await exclusiveAvailable(),false);
 });
 assert.equal(await exclusiveAvailable(),true);
});
it('SQL financial-source statements acquire shared admission even when no rows match',async()=>{
 for(const table of ['invoices','payments','refunds','inventory_movements','bank_transactions','accounting_journals']){
  await db.transaction(async()=>{
   await db.query('DELETE FROM "'+schema+'"."'+table+'" WHERE false');
   assert.equal(await exclusiveAvailable(),false,table+' must protect its source statement before row and ledger locks');
  });
  assert.equal(await exclusiveAvailable(),true);
 }
 await verifyPostgresMigrations(db,schema);
});
it('exclusive cutover excludes ordinary admission and releases its boundary on rollback',async()=>{
 await assert.rejects(()=>db.transaction(async()=>{
  await lockPostgresFinancialExclusive(db,schema);
  const shared=await peer.transaction(async()=>Boolean((await peer.query('SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1,19204400)) acquired',[schema])).rows[0].acquired));
  assert.equal(shared,false);throw Error('Controlled failed cutover');
 }),/Controlled failed cutover/);
 assert.equal(await exclusiveAvailable(),true);
 await assert.rejects(()=>lockPostgresFinancialExclusive(db,schema),/requires its transaction/);
 await assert.rejects(()=>lockPostgresFinancialShared(db,schema),/requires its transaction/);
});
