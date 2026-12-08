import {createHmac} from 'node:crypto';
import {HttpError} from '../http-error';
import {validateSettingValues} from '../settings-validation';
import {encryptCredential} from '../secrets';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {pgRecord} from './pg-customer-finance';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export const ACCESS_FLAGS=['hide.prices','repairs.only_assigned','hide.costs'] as const;
const sensitive=new Set(['sms_api_key','sms_webhook_url','postal_api_url']);
export function settingsOperationPayload(values:Record<string,string>){
 const payload:Record<string,string>={};
 for(const [key,value]of Object.entries(values)){if(sensitive.has(key)&&value){const secret=process.env.REPAID_ENCRYPTION_KEY;if(!secret||!/^[a-f0-9]{64}$/i.test(secret))throw new HttpError(503,'کلید رمزگذاری پایدار تنظیم نشده است.');payload[key]='hmac:'+createHmac('sha256',Buffer.from(secret,'hex')).update('repaid-settings\0'+key+'\0'+value).digest('hex');}else payload[key]=value;}
 return payload;
}
export class PostgresSettings{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(table:string)=>postgresRelation(this.schema,table);
 async flags(token:string|undefined){return this.db.transaction(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token);if(!['owner','admin','manager'].includes(actor.session.user.role))throw new HttpError(403,'دسترسی غیرمجاز است.');
  const rows=(await this.db.query(`SELECT key,value FROM ${this.q('settings')} WHERE key=ANY($1::text[])`,[ACCESS_FLAGS.map(flag=>'flag:'+flag)])).rows;return {flags:Object.fromEntries(ACCESS_FLAGS.map(flag=>[flag,rows.find(row=>row.key==='flag:'+flag)?.value==='1']))};
 },{isolation:'repeatable read',readOnly:true});}
 async save(token:string|undefined,payload:unknown,key:string|null,flag=false){
  const body=pgRecord(payload),identity=await requirePostgresIdentity(this.db,this.schema,token,flag?'team.manage':'settings.edit');
  let values:Record<string,string>;
  if(flag){if(!['owner','admin'].includes(identity.session.user.role))throw new HttpError(403,'تغییر دسترسی فقط توسط مدیر ارشد مجاز است.');if(!ACCESS_FLAGS.includes(body.flag as typeof ACCESS_FLAGS[number])||typeof body.value!=='boolean')throw new HttpError(400,'فلگ و وضعیت معتبر لازم است.');values={['flag:'+body.flag]:body.value?'1':'0'};}
  else values=validateSettingValues(body.values,identity.session.user.role);
  const expectedProfiles=body.expected_print_profiles;
  if(expectedProfiles!==undefined&&(!Object.hasOwn(values,'print_profiles')||typeof expectedProfiles!=='string'||expectedProfiles.length>96000))throw new HttpError(400,'نسخهٔ پروفایل‌های چاپ معتبر نیست.');
  const request=flag?body:{values:settingsOperationPayload(values),...(expectedProfiles===undefined?{}:{expected_print_profiles:expectedProfiles})},permission=flag?'team.manage':'settings.edit';
  return this.db.transaction(async()=>{
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'company-settings']);
   const branch=(await this.db.query(`SELECT id FROM ${this.q('branches')} WHERE is_active=1 AND ($1::bigint IS NULL OR id=$1) ORDER BY id LIMIT 1`,[['owner','admin'].includes(identity.session.user.role)?null:identity.branchId])).rows[0];if(!branch)throw new HttpError(409,'یک شعبهٔ فعال لازم است.');
   const privilege=(role:string)=>{if((flag||Object.keys(values).some(name=>name.startsWith('sms_')))&&!['owner','admin'].includes(role))throw new HttpError(403,'این تنظیم فقط توسط مدیر ارشد قابل تغییر است.');};
   return postgresDurableOperation(this.db,this.schema,token??'',{permission,branchId:safePostgresInteger(branch.id),operation:flag?'settings.flag':'settings.save',scope:'business',key,payload:request,authorizeReplay:async actor=>privilege(actor.session.user.role)},async actor=>{
    privilege(actor.session.user.role);const before:Record<string,string>={},after:Record<string,string>={};
    for(const [name,canonical]of Object.entries(values).sort(([a],[b])=>a.localeCompare(b))){
     const previous=(await this.db.query(`SELECT value FROM ${this.q('settings')} WHERE key=$1 FOR UPDATE`,[name])).rows[0],value=name==='sms_api_key'?encryptCredential(canonical):canonical;
     if(name==='print_profiles'&&expectedProfiles!==undefined&&String(previous?.value??'{}')!==expectedProfiles)throw new HttpError(409,'پروفایل‌های چاپ تغییر کرده‌اند؛ صفحه را تازه‌سازی کنید.');
     before[name]=sensitive.has(name)?'[redacted]':name==='print_logo'&&previous?.value?'[PNG]':String(previous?.value??'');
     after[name]=sensitive.has(name)?'[redacted]':name==='print_logo'&&canonical?'[PNG]':canonical;
     await this.db.query(`INSERT INTO ${this.q('settings')}(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`,[name,value]);
    }
    await this.db.query(`INSERT INTO ${this.q('audit_logs')}(user_id,action,entity,"before","after",branch_id) VALUES($1,'update',$2,$3,$4,$5)`,[actor.session.user.id,flag?'access_flag':'settings',JSON.stringify(before),JSON.stringify(after),actor.branchId]);
    return flag?{done:true}:{ok:true,keys:Object.keys(after)};
   });
  });
 }
}
