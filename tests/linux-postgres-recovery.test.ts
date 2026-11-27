import {it} from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,randomBytes} from 'node:crypto';
import {linuxRecoveryPath,parseLinuxRecoveryManifest,parseLinuxBackupPolicy,successfulResticSnapshot,checkLinuxRecoveryAge,postgresRecoveryToolEnvironment,verifyLinuxRecoveryCredential,type LinuxRecoveryManifest} from '../src/lib/db/postgres-linux-recovery';

const hash='a'.repeat(64),snapshot='b'.repeat(64);
function manifest():LinuxRecoveryManifest{return {format:1,set:'set-'+'c'.repeat(24),created_at:'2026-11-21T10:00:00.000Z',schema:'repaid',schema_version:18,server:{address:'127.0.0.1',port:5432,version:170011},schema_sha256:hash,dump_sha256:hash,secrets_sha256:hash,object_root:'/var/lib/repaid/objects',tables:[{name:'customers',rows:'9007199254740993'}],objects:[{key:hash,size:42}]};}

it('accepts exact table counts without narrowing them to floating point',()=>{const value=manifest();assert.equal(parseLinuxRecoveryManifest(value).tables[0].rows,'9007199254740993');});
it('allows an off-site repository policy without accepting database or process overrides',()=>{
 const result=parseLinuxBackupPolicy('RESTIC_REPOSITORY_FILE=/etc/repaid/offsite\nREPAID_BACKUP_REQUIRE_OFFSITE=1\nREPAID_BACKUP_RETENTION=0\nREPAID_BACKUP_MAX_AGE_SECONDS=1800');
 assert.equal(result.RESTIC_REPOSITORY_FILE,'/etc/repaid/offsite');
 assert.equal(result.REPAID_BACKUP_REQUIRE_OFFSITE,'1');
 for(const value of ['REPAID_PG_URL=remote','REPAID_PG_RECOVERY_STATE=/other','NODE_OPTIONS=--require other','REPAID_BACKUP_RETENTION=maybe','REPAID_BACKUP_MAX_AGE_SECONDS=1'])assert.throws(()=>parseLinuxBackupPolicy(value));
});
it('rejects unsupported recovery formats, malformed hashes, namespaces and dates',()=>{
 for(const changed of [{format:2},{set:'set-../live'},{schema:'public; DROP DATABASE live'},{schema_sha256:'not-a-hash'},{dump_sha256:''},{secrets_sha256:''},{created_at:'invalid'},{object_root:'/var/lib/../secrets'}])assert.throws(()=>parseLinuxRecoveryManifest({...manifest(),...changed}));
});
it('requires explicit source server and migration evidence',()=>{
 for(const changed of [{schema_version:17},{schema_version:18.5},{server:null},{server:{address:'',port:5432,version:170011}},{server:{address:'127.0.0.1',port:0,version:170011}},{server:{address:'127.0.0.1',port:5432,version:160011}}])assert.throws(()=>parseLinuxRecoveryManifest({...manifest(),...changed}));
});
it('rejects duplicate and malformed object evidence before constructing filenames',()=>{
 const object=manifest().objects[0];for(const objects of [[object,object],[{...object,key:'../../private'}],[{...object,size:-1}],[{...object,size:0.5}],[{...object,size:Number.MAX_SAFE_INTEGER+1}]])assert.throws(()=>parseLinuxRecoveryManifest({...manifest(),objects}));
});
it('rejects duplicate tables, invalid relation names and lossy row count types',()=>{
 const table=manifest().tables[0];for(const tables of [[table,table],[{...table,name:'customers;DELETE'}],[{...table,rows:'1.2'}],[{...table,rows:3}],[]])assert.throws(()=>parseLinuxRecoveryManifest({...manifest(),tables}));
});
it('rejects relative, ambiguous, glob-bearing, root and control-character paths',()=>{
 assert.equal(linuxRecoveryPath('/var/lib/repaid/private objects'),'/var/lib/repaid/private objects');
 for(const value of ['/', './data','/var/../etc','/var//data','/var/data/','/var/data*','/var/data[1]','/var/data\nsecret','D:\\data',undefined])assert.throws(()=>linuxRecoveryPath(value));
});
it('requires successful complete encrypted snapshot, including rejecting exit 3 partial backups',()=>{
 const summary={message_type:'summary',snapshot_id:snapshot};assert.equal(successfulResticSnapshot([{message_type:'status'},summary],0),snapshot);
 for(const code of [1,3,10,-1])assert.throws(()=>successfulResticSnapshot([summary],code));
 for(const messages of [[],[summary,summary],[{...summary,dry_run:true}],[{...summary,snapshot_id:snapshot.slice(0,8)}],[{message_type:'error'},summary]])assert.throws(()=>successfulResticSnapshot(messages,0));
});
it('checks original recovery point age and rejects future dates or invalid freshness policy',()=>{
 const now=Date.parse('2026-11-21T12:00:00Z');checkLinuxRecoveryAge('2026-11-21T11:00:00Z',7200,now);
 for(const [created,maxAge]of [['2026-11-21T09:59:59Z',7200],['2026-11-21T12:06:00Z',7200],['invalid',7200],['2026-11-21T11:00:00Z',NaN],['2026-11-21T11:00:00Z',0]] as const)assert.throws(()=>checkLinuxRecoveryAge(created,maxAge,now));
});
it('pins native PostgreSQL connection while stripping inherited libpq and application secrets',()=>{
 const environment=postgresRecoveryToolEnvironment({PATH:'/usr/bin',PGSERVICE:'wrong-db',PGSERVICEFILE:'/private/old.conf',PGOPTIONS:'-c search_path=wrong',PGDATABASE:'live',PGSSLMODE:'disable',PGPASSWORD:'old',REPAID_ENCRYPTION_KEY:'never-forward',REPAID_PG_URL:'never-forward'},new URL('postgresql://backup:p%40ss@database.example.invalid/panel'),false,'/etc/repaid/ca.crt');
 assert.equal(environment.PGHOST,'database.example.invalid');assert.equal(environment.PGDATABASE,'panel');assert.equal(environment.PGPASSWORD,'p@ss');assert.equal(environment.PGSSLMODE,'verify-full');assert.equal(environment.PGSSLROOTCERT,'/etc/repaid/ca.crt');assert.equal(environment.PGSERVICE,undefined);assert.equal(environment.PGSERVICEFILE,undefined);assert.equal(environment.REPAID_ENCRYPTION_KEY,undefined);assert.equal(environment.REPAID_PG_URL,undefined);assert.ok(!String(environment.PGOPTIONS).includes('wrong'));assert.equal(environment.PATH,'/usr/bin');
});
it('permits explicit loopback plaintext and rejects remote plaintext',()=>{
 assert.equal(postgresRecoveryToolEnvironment({},new URL('postgresql://backup@127.0.0.1/test'),true).PGSSLMODE,'disable');
 assert.throws(()=>postgresRecoveryToolEnvironment({},new URL('postgresql://backup@database.example.invalid/panel'),true),/loopback/);
});
it('authenticates escrowed encryption key against real stored credentials without returning plaintext',()=>{
 const key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),privateValue='private customer credential';
 const bytes=Buffer.concat([cipher.update(privateValue),cipher.final()]),payload=['v2',iv.toString('base64'),bytes.toString('base64'),cipher.getAuthTag().toString('base64')].join('.');
 assert.equal(verifyLinuxRecoveryCredential(payload,key.toString('hex')),undefined);
 for(const [value,secret]of [[payload,randomBytes(32).toString('hex')],['v2.bad.data.bad',key.toString('hex')],[payload,'invalid']])assert.throws(()=>verifyLinuxRecoveryCredential(value,secret),error=>error instanceof Error&&!error.message.includes(privateValue)&&!error.message.includes(secret));
});
