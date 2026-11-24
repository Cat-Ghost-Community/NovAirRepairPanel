import {after,it} from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {postgresFailure} from '../../src/lib/db/pg-http';
import {HttpError} from '../../src/lib/http-error';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native availability fixture required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true,maxConnections:1});
after(()=>db.close());

it('bounds a real saturated pool checkout, reports retryable unavailability and recovers after the held transaction ends',async()=>{
 let entered!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;}),finish=new Promise<void>(resolve=>{release=resolve;});
 const held=db.transaction(async()=>{await db.query('SELECT 1');entered();await finish;});
 try{
  await ready;let failure:unknown;
  try{await db.query('SELECT 2');assert.fail('A fully occupied single-connection pool cannot admit a second query');}catch(error){failure=error;}
  assert(failure instanceof Error);assert.equal(failure.message,'timeout exceeded when trying to connect');
  const response=postgresFailure(failure);assert.equal(response.status,503);assert.equal(response.headers.get('Retry-After'),'1');assert.equal((await response.json()).code,'DATABASE_BUSY');assert.equal(db.metrics().waiting,0);assert.equal(db.metrics().total,1);
 }finally{release();await held;}
 assert.equal((await db.query('SELECT 2 n')).rows[0].n,2);
});
it('handles known connection failures without exposing raw details and leaves invalid credentials or unexpected failures visible as errors',async()=>{
 const messages:string[]=[],original=console.error;console.error=(...values:unknown[])=>{messages.push(values.map(String).join(' '));};
 try{
  for(const code of ['ECONNREFUSED','ECONNRESET','ETIMEDOUT','08006','57P03']){
   const response=postgresFailure(Object.assign(Error('Synthetic sensitive connection details'),{code}));assert.equal(response.status,503);assert.equal((await response.json()).code,'DATABASE_BUSY');
  }
  for(const error of [Object.assign(Error('Synthetic invalid credential'),{code:'28P01'}),Error('Synthetic unexpected failure'),Error('some other timeout')]){
   const response=postgresFailure(error);assert.equal(response.status,500);assert(!(await response.text()).includes('Synthetic'));
  }
  assert(messages.every(message=>!message.includes('Synthetic')));
  assert.equal(postgresFailure(new HttpError(403,'Forbidden')).status,403);
 }finally{console.error=original;}
});
