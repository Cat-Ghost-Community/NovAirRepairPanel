import {ROLE_ORDER,ROLE_PERMISSIONS,type AccountRole} from '../auth-roles';
import {HttpError} from '../http-error';
import {panelRoleKey,panelUserKey,readSectionPolicy,validSectionRules} from '../panel-access-policy';
import {hasSidebarAccess,panelSections} from '../page-permissions';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgId,pgRecord,pgText,postgresFinancialAudit} from './pg-customer-finance';
import {postgresRelation,type Scope} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import type {PostgresDatabase} from './postgres';

function assertOwner(actor:Scope){
 if(actor.session.user.role!=='owner')throw new HttpError(403,'تنظیم دسترسی بخش‌های پنل فقط برای مالک مجاز است.');
}

export class PostgresPanelAccess {
 constructor(private db:PostgresDatabase,private schema:string){}
 private table(name:string){return postgresRelation(this.schema,name);}

 private async subject(scope:unknown,subject:unknown,lock=false){
  if(scope==='role'){
   if(subject==='owner'||!ROLE_ORDER.includes(subject as AccountRole))throw new HttpError(400,'نقش قابل تنظیم را انتخاب کنید.');
   return {key:panelRoleKey(String(subject)),userId:null,defaults:ROLE_PERMISSIONS[String(subject)]};
  }
  if(scope!=='user')throw new HttpError(400,'نوع دسترسی معتبر نیست.');
  const id=pgId(subject);
  const target=(await this.db.query(`SELECT role FROM ${this.table('users')} WHERE id=$1 AND is_active=1${lock?' FOR SHARE':''}`,[id])).rows[0];
  if(!target||target.role==='owner')throw new HttpError(404,'حساب کارمند قابل تنظیم یافت نشد.');
  return {key:panelUserKey(id),userId:id,defaults:null};
 }

 async read(token:string|undefined,scope:string|null,subject:string|null,search:string|null){
  assertOwner(await requirePostgresIdentity(this.db,this.schema,token,'settings.edit'));
  if(scope==='search'){
   const term=pgText(search,100)??'';
   const rows=(await this.db.query(`SELECT u.id,u.name,u.role,b.name branch FROM ${this.table('users')} u
     LEFT JOIN ${this.table('branches')} b ON b.id=u.branch_id WHERE u.is_active=1 AND u.role<>'owner'
     AND ($1='' OR strpos(lower(u.name),lower($1))>0 OR strpos(lower(u.email),lower($1))>0)
     ORDER BY u.name,u.id LIMIT 26`,[term])).rows;
   return {users:rows.slice(0,25).map(row=>({id:pgId(row.id),name:String(row.name),role:String(row.role),branch:row.branch==null?null:String(row.branch)})),more:rows.length>25};
  }
  const target=await this.subject(scope,subject);
  const row=(await this.db.query(`SELECT value FROM ${this.table('settings')} WHERE key=$1`,[target.key])).rows[0];
  return {...readSectionPolicy(row?.value),defaults:target.defaults?panelSections.filter(path=>hasSidebarAccess(target.defaults,path)):null};
 }

 async save(token:string|undefined,input:unknown,key:unknown){
  assertOwner(await requirePostgresIdentity(this.db,this.schema,token,'settings.edit'));
  const body=pgRecord(input),version=body.version;
  if(typeof version!=='number'||!Number.isSafeInteger(version)||version<0||!validSectionRules(body.rules))
   throw new HttpError(400,'قواعد دسترسی یا نسخه معتبر نیستند.');
  const branch=(await this.db.query(`SELECT id FROM ${this.table('branches')} WHERE is_active=1 ORDER BY id LIMIT 1`)).rows[0];
  if(!branch)throw new HttpError(409,'یک شعبهٔ فعال لازم است.');
  return postgresDurableOperation(this.db,this.schema,token??'',{
   permission:'settings.edit',branchId:pgId(branch.id),operation:'settings.panel_access',scope:'business',key,payload:body,
   authorizeReplay:async actor=>{assertOwner(actor);await this.subject(body.scope,body.subject);},
  },async actor=>{
   assertOwner(actor);
   const target=await this.subject(body.scope,body.subject,true);
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,target.key]);
   const row=(await this.db.query(`SELECT value FROM ${this.table('settings')} WHERE key=$1 FOR UPDATE`,[target.key])).rows[0];
   const previous=readSectionPolicy(row?.value);
   if(previous.version!==version)throw new HttpError(409,'تنظیمات تغییر کرده است. آخرین نسخه را بارگذاری کنید.');
   const next={version:version+1,rules:body.rules};
   await this.db.query(`INSERT INTO ${this.table('settings')}(key,value) VALUES($1,$2)
    ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`,[target.key,JSON.stringify(next)]);
   await postgresFinancialAudit(this.db,this.schema,actor,'update','panel_access',target.userId,{subject:target.key,previous,next});
   return next;
  });
 }
}
