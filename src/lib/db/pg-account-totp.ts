import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {deriveLoginHash} from '../credential-verification';
import {HttpError} from '../http-error';
import {toEnDigits} from '../format';
import {decryptCredential,encryptCredential} from '../secrets';
import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';
import {postgresSessionExpiry} from './pg-session-expiry';
import {reserveReauthentication} from './pg-reauthentication';

const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(value:Buffer){
 let bits=0,buffer=0,result='';
 for(const byte of value){
  buffer=(buffer<<8)|byte;bits+=8;
  while(bits>=5){bits-=5;result+=alphabet[(buffer>>bits)&31];}
 }
 return bits?result+alphabet[(buffer<<(5-bits))&31]:result;
}

export function accountTotpCode(secret:Buffer,step:number){
 const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));
 const mac=createHmac('sha1',secret).update(counter).digest(),offset=mac[mac.length-1]&15;
 return String((mac.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}

function totpStep(secret:string,input:string,last:number){
 if(!/^\d{6}$/.test(input))return null;
 const key=Buffer.from(decryptCredential(secret),'hex'),current=Math.floor(Date.now()/30000);
 for(const step of [current,current-1,current+1])if(step>last&&timingSafeEqual(Buffer.from(input),Buffer.from(accountTotpCode(key,step))))return step;
 return null;
}
const recoveryDigest=(code:string)=>createHash('sha256').update(code).digest('hex');

// The caller holds the account row lock in the same transaction as session creation.
export async function consumeAccountTotp(db:PostgresDatabase,schema:string,userId:number|string,input:unknown){
 const t=postgresRelation(schema,'account_totp');
 const factor=(await db.query(`SELECT secret,last_step,recovery_hashes FROM ${t} WHERE user_id=$1 AND enrolled_at IS NOT NULL FOR UPDATE`,[userId])).rows[0];
 if(!factor)return;
 if(typeof input!=='string')throw new HttpError(428,'کد تأیید دومرحله‌ای لازم است.');
 const code=toEnDigits(input.trim()).toLowerCase(),step=totpStep(String(factor.secret),code,Number(factor.last_step));
 if(step!=null){await db.query(`UPDATE ${t} SET last_step=$2 WHERE user_id=$1`,[userId,step]);return;}
 if(/^[a-f0-9]{20}$/.test(code)){
  const hashed=recoveryDigest(code),hashes=factor.recovery_hashes as string[];
  if(hashes.some(item=>timingSafeEqual(Buffer.from(item,'hex'),Buffer.from(hashed,'hex')))){
   await db.query(`UPDATE ${t} SET recovery_hashes=array_remove(recovery_hashes,$2) WHERE user_id=$1`,[userId,hashed]);return;
  }
 }
 throw new HttpError(428,'کد تأیید معتبر نیست یا قبلاً استفاده شده است.');
}

export async function configureAccountTotp(db:PostgresDatabase,schema:string,userId:number,sessionToken:string,body:Record<string,unknown>){
 const q=(name:string)=>postgresRelation(schema,name);
 const password=body.password,action=body.action;
 if(typeof password!=='string'||!password||password.length>1024||!['begin','rotate','confirm'].includes(String(action)))throw new HttpError(400,'درخواست تأیید دومرحله‌ای معتبر نیست.');
 await reserveReauthentication(db,schema,userId,'totp');
 const current=(await db.query(`SELECT password_hash FROM ${q('users')} WHERE id=$1 AND is_active=1`,[userId])).rows[0];
 const hash=/^scrypt\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(String(current?.password_hash));
 if(!hash||!timingSafeEqual(await deriveLoginHash(password,hash[1],true),Buffer.from(hash[2],'hex')))throw new HttpError(403,'گذرواژه فعلی درست نیست.');
 return db.transaction(async()=>{
  const user=(await db.query(`SELECT id FROM ${q('users')} WHERE id=$1 AND password_hash=$2 AND is_active=1 AND role IN ('owner','admin') FOR UPDATE`,[userId,current.password_hash])).rows[0];
  if(!user||!(await db.query(`SELECT token FROM ${q('sessions')} WHERE user_id=$1 AND token=$2
    AND (${postgresSessionExpiry('expires_at')})>statement_timestamp() FOR UPDATE`,[userId,sessionToken])).rowCount)throw new HttpError(403,'نشست یا دسترسی معتبر نیست.');
  const existing=(await db.query(`SELECT secret,pending_secret,pending_session,enrolled_at,setup_until>CURRENT_TIMESTAMP ready FROM ${q('account_totp')} WHERE user_id=$1 FOR UPDATE`,[userId])).rows[0];
  if(action==='rotate'){
   if(!existing?.enrolled_at)throw new HttpError(409,'تأیید دومرحله‌ای هنوز فعال نیست.');
   await consumeAccountTotp(db,schema,userId,body.current_code);
   const key=randomBytes(20);
   await db.query(`UPDATE ${q('account_totp')} SET pending_secret=$2,pending_session=$3,setup_until=CURRENT_TIMESTAMP+interval '10 minutes' WHERE user_id=$1`,[userId,encryptCredential(key.toString('hex')),sessionToken]);
   return {secret:base32(key)};
  }
  if(action==='begin'){
   if(existing?.enrolled_at)throw new HttpError(409,'برای جایگزینی برنامه، کد فعلی یا کد بازیابی را وارد کنید.');
   const key=randomBytes(20),secret=encryptCredential(key.toString('hex'));
   await db.query(`INSERT INTO ${q('account_totp')}(user_id,secret,setup_until,pending_session) VALUES($1,$2,CURRENT_TIMESTAMP+interval '10 minutes',$3)
   ON CONFLICT(user_id) DO UPDATE SET secret=EXCLUDED.secret,setup_until=EXCLUDED.setup_until,pending_session=EXCLUDED.pending_session`,[userId,secret,sessionToken]);
   return {secret:base32(key)};
  }
  const secret=existing?.enrolled_at?existing.pending_secret:existing?.secret;
  if(!existing?.ready||existing.pending_session!==sessionToken||!secret||typeof body.code!=='string')throw new HttpError(400,'راه‌اندازی منقضی شده است.');
  const step=totpStep(String(secret),toEnDigits(body.code.trim()),-1);
  if(step==null)throw new HttpError(400,'کد برنامهٔ تأیید معتبر نیست.');
  const codes=Array.from({length:8},()=>randomBytes(10).toString('hex'));
  await db.query(`UPDATE ${q('account_totp')} SET enrolled_at=CURRENT_TIMESTAMP,last_step=$2,recovery_hashes=$3,secret=$4,pending_secret=NULL,pending_session=NULL WHERE user_id=$1`,[userId,step,codes.map(recoveryDigest),secret]);
  await db.query(`DELETE FROM ${q('sessions')} WHERE user_id=$1 AND token<>$2`,[userId,sessionToken]);
  await db.query(`INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id) VALUES($1,$2,'user',$1)`,[userId,existing.enrolled_at?'rotate_totp':'enable_totp']);
  return {codes};
 });
}

// The deployment CLI invokes this through the owned database's migrator.
export async function resetPostgresAccountTotp(db:PostgresDatabase,schema:string,id:number,reason:string){
 if(!Number.isSafeInteger(id)||id<=0||reason.trim().length<10||reason.length>1000||reason.includes('\0'))throw Error('Exact account ID and recovery reason required');
 const q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  if(!(await db.query(`SELECT 1 FROM ${q('users')} WHERE id=$1 AND is_active=1 FOR UPDATE`,[id])).rowCount)throw Error('Active account required');
  if(!(await db.query(`DELETE FROM ${q('account_totp')} WHERE user_id=$1 RETURNING user_id`,[id])).rowCount)throw Error('No registered factor for this account');
  await db.query(`DELETE FROM ${q('sessions')} WHERE user_id=$1`,[id]);
  await db.query(`INSERT INTO ${q('audit_logs')}(action,entity,entity_id,"after") VALUES('operator_reset_totp','user',$1,$2)`,[id,JSON.stringify({reason:reason.trim()})]);
 });
}
