import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {applicationPostgres,readyApplicationPostgres,closeApplicationPostgres} from '../../src/lib/db/pg-application';

const source=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(source).pathname!=='/'+database)throw Error('Disposable application startup fixture required');
const suffix=randomBytes(12).toString('hex'),name='repaid_phase01_'+suffix,schema='repaid_integration_'+suffix,url=new URL(source);url.pathname='/'+name;
const admin=createPostgresDatabase({connectionString:source,allowLocalPlaintext:true,statementTimeoutMs:300000});
let created=false,operator:ReturnType<typeof createPostgresDatabase>;
const environment={REPAID_DATABASE_ENGINE:'postgres',REPAID_PG_INTEGRATION:'1',REPAID_PG_URL:url.toString(),REPAID_PG_SCHEMA:schema,APP_ORIGIN:'http://127.0.0.1:3100'},prior=new Map(Object.keys(environment).map(key=>[key,process.env[key]]));
before(async()=>{
 await admin.query('CREATE DATABASE "'+name+'"');created=true;operator=createPostgresDatabase({connectionString:url.toString(),allowLocalPlaintext:true});Object.assign(process.env,environment);
});
after(async()=>{
 try{await closeApplicationPostgres();await operator?.close();if(created)await admin.query('DROP DATABASE "'+name+'" WITH (FORCE)');}
 finally{await admin.close();for(const [key,value]of prior)if(value===undefined)delete process.env[key];else process.env[key]=value;}
});

it('recovers a failed startup check after explicit administrative migrations without cached permanent failure or startup DDL',async()=>{
 const application=applicationPostgres(),first=await Promise.allSettled([readyApplicationPostgres(),readyApplicationPostgres()]);
 assert(first.every(result=>result.status==='rejected'&&(result.reason as {code?:string}).code==='42P01'));
 assert.equal((await operator.query('SELECT 1 FROM pg_namespace WHERE nspname=$1',[schema])).rowCount,0,'Startup must not invent or migrate a schema');
 await applyPostgresMigrations(operator,schema);
 const recovered=await Promise.all([readyApplicationPostgres(),readyApplicationPostgres()]);
 assert.equal(recovered[0],application);assert.equal(recovered[1],application);assert.equal(application.database.metrics().max,10);
 assert.equal((await recovered[0].database.query('SELECT 1 n')).rows[0].n,1);
});
