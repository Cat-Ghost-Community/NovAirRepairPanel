import {HttpError} from '../http-error';
import {createHmac} from 'node:crypto';
import {hashLoginPassword} from '../credential-verification';
import {toEnDigits} from '../format';
import {hasPerm} from '../perms-shared';
import {PERM_CATALOG,PERM_TEMPLATES} from '../permission-catalog';
import {resolvePaging} from '../pagination';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {postgresFinancialAudit,pgRecord,pgId} from './pg-customer-finance';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

const roles=['owner','manager','repair_manager','technician','reception','inventory','accountant','sales'];
type Fields=Record<string,string|number|null>;
function text(value:unknown,max:number,required=false){if(typeof value!=='string'||value.includes('\0')||value.length>max||required&&!value.trim())throw new HttpError(400,'متن معتبر وارد کنید.');return value.trim();}
export function postgresUserFields(payload:unknown,create=false){
 const b=pgRecord(payload),fields:Fields={};
 if(create||b.name!==undefined)fields.name=text(b.name,180,true);
 if(create){const email=text(b.email,254,true).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new HttpError(400,'ایمیل معتبر وارد کنید.');fields.email=email;}
 if(create||b.role!==undefined){const role=b.role??'technician';if(typeof role!=='string'||!roles.includes(role))throw new HttpError(400,'نقش معتبر نیست.');fields.role=role;}
 if(create||b.branch_id!==undefined)fields.branch_id=b.branch_id==null||b.branch_id===''?null:pgId(b.branch_id);
 if(create||b.phone!==undefined){let phone=toEnDigits(String(b.phone??'')).replace(/\D/g,'');if(phone.startsWith('98'))phone='0'+phone.slice(2);if(/^9\d{9}$/.test(phone))phone='0'+phone;if(phone&&!/^09\d{9}$/.test(phone))throw new HttpError(400,'شماره موبایل معتبر نیست.');fields.phone=phone||null;}
 if(create||b.avatar_color!==undefined){const color=b.avatar_color??'#3563f6';if(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))throw new HttpError(400,'رنگ معتبر وارد کنید.');fields.avatar_color=color;}
 if(b.is_active!==undefined){if(![true,false,0,1].includes(b.is_active as boolean|number))throw new HttpError(400,'وضعیت حساب معتبر نیست.');fields.is_active=b.is_active?1:0;}
 if(create||b.password!==undefined){if(typeof b.password!=='string'||b.password.length<12||b.password.length>1024||b.password.includes('\0'))throw new HttpError(400,'گذرواژه باید بین ۱۲ تا ۱۰۲۴ نویسه باشد.');}
 if(!create&&!Object.keys(fields).length&&b.password===undefined)throw new HttpError(400,'تغییری ارسال نشده است.');
 return {fields,password:typeof b.password==='string'?b.password:undefined};
}
function administrative(role:string){if(!['owner','admin'].includes(role))throw new HttpError(403,'فقط مدیر ارشد مجاز است.');}
function credentialOperationPayload(payload:unknown){
 const body=pgRecord(payload);if(body.password===undefined)return body;
 const key=process.env.REPAID_ENCRYPTION_KEY;if(!key||!/^[a-f0-9]{64}$/i.test(key))throw new HttpError(503,'کلید پایدار امنیت سامانه تنظیم نشده است.');
 // An unkeyed request digest would become a fast password-guessing oracle in
 // an otherwise scrypt-protected database. Receipts retain only keyed evidence.
 return {...body,password:{hmac:createHmac('sha256',Buffer.from(key,'hex')).update('repaid-user-operation\0').update(String(body.password)).digest('hex')}};
}
function permittedOwner(actor:string,target:string){if(target==='owner'&&actor!=='owner')throw new HttpError(403,'تغییر حساب مالک مجاز نیست.');}
export type TeamUser={id:number;name:string;email:string;role:string;branch_id:number|null;phone:string|null;is_active:number;avatar_color:string;created_at:string;branch_name:string|null;open_repairs:number};
function userRow(row:Record<string,unknown>):TeamUser{return {...row,id:safePostgresInteger(row.id as string),branch_id:row.branch_id==null?null:safePostgresInteger(row.branch_id as string),is_active:safePostgresInteger(row.is_active as string),open_repairs:safePostgresInteger((row.open_repairs??0) as string)} as TeamUser;}

export class PostgresTeam{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(table:string)=>postgresRelation(this.schema,table);
 async choices(token:string|undefined,branch:number|null,role?:string){
  const scope=await requirePostgresIdentity(this.db,this.schema,token,undefined,branch);if(role&&(!/^[a-z_]{1,40}$/.test(role)))throw new HttpError(400,'نقش معتبر نیست.');
  return {users:(await this.db.query(`SELECT id,name,role,branch_id,avatar_color FROM ${this.q('users')} WHERE is_active=1 AND ($1::bigint IS NULL OR branch_id=$1) AND ($2::text IS NULL OR role=$2) ORDER BY name,id LIMIT 500`,[scope.branchId,role||null])).rows.map(row=>({...row,id:safePostgresInteger(row.id),branch_id:row.branch_id==null?null:safePostgresInteger(row.branch_id)}))};
 }
 async page(token:string|undefined,branch:number|null,sp:Record<string,string|undefined>){
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'team.view',branch),status=sp.status==='all'?'all':sp.status==='inactive'?'inactive':'active',filter=`($1::bigint IS NULL OR u.branch_id=$1) AND ($2='all' OR u.is_active=CASE WHEN $2='active' THEN 1 ELSE 0 END)`,values=[scope.branchId,status];
   const total=safePostgresInteger((await this.db.query(`SELECT count(*) n FROM ${this.q('users')} u WHERE ${filter}`,values)).rows[0].n),paging=resolvePaging(sp,total);
   const users=(await this.db.query(`SELECT u.id,u.name,u.email,u.role,u.branch_id,u.phone,u.is_active,u.avatar_color,u.created_at,b.name branch_name,(SELECT count(*) FROM ${this.q('repair_tickets')} t JOIN ${this.q('repair_statuses')} s ON s.id=t.status_id WHERE t.technician_id=u.id AND s.is_open=1 AND ($1::bigint IS NULL OR t.branch_id=$1)) open_repairs FROM ${this.q('users')} u LEFT JOIN ${this.q('branches')} b ON b.id=u.branch_id WHERE ${filter} ORDER BY u.name,u.id LIMIT $3 OFFSET $4`,[...values,paging.perPage,paging.offset])).rows.map(userRow);
   const branches=(await this.db.query(`SELECT id,name,code,address,city,phone FROM ${this.q('branches')} WHERE ($1::bigint IS NULL OR id=$1) ORDER BY name,id`,[scope.branchId])).rows.map(row=>({...row,id:safePostgresInteger(row.id)})) as {id:number;name:string;code:string;address:string|null;city:string|null;phone:string|null}[];
   const branchStaff=new Map((await this.db.query(`SELECT u.branch_id,count(*) n FROM ${this.q('users')} u WHERE ${filter} GROUP BY u.branch_id`,values)).rows.map(row=>[Number(row.branch_id),safePostgresInteger(row.n)]));
   const counts=(await this.db.query(`SELECT count(*) FILTER(WHERE is_active=1) active,count(*) FILTER(WHERE is_active=0) inactive FROM ${this.q('users')} WHERE ($1::bigint IS NULL OR branch_id=$1)`,[scope.branchId])).rows[0];
   return {session:scope.session,status,users,branches,branchStaff,total,paging,activeCount:safePostgresInteger(counts.active),inactiveCount:safePostgresInteger(counts.inactive),canManageAccounts:['owner','admin'].includes(scope.session.user.role)&&hasPerm(scope.permissions,'settings.edit'),canManagePermissions:['owner','admin'].includes(scope.session.user.role)&&hasPerm(scope.permissions,'team.manage')};
  },{isolation:'repeatable read',readOnly:true});
 }
 private async command<T>(token:string|undefined,permission:string,operation:string,payload:unknown,key:string|null,work:(scope:Awaited<ReturnType<typeof requirePostgresIdentity>>)=>Promise<T>){
  return this.db.transaction(async()=>{
   // Serialize administration BEFORE locking actor/target rows: simultaneous
   // owners editing one another cannot deadlock or remove the last owner.
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),19204331)',[this.schema]);
   const identity=await requirePostgresIdentity(this.db,this.schema,token,permission);administrative(identity.session.user.role);
   const branch=(await this.db.query(`SELECT id FROM ${this.q('branches')} WHERE is_active=1 ORDER BY id LIMIT 1`)).rows[0];if(!branch)throw new HttpError(409,'یک شعبه فعال لازم است.');
   return postgresDurableOperation(this.db,this.schema,token??'',{permission,branchId:safePostgresInteger(branch.id),operation,key,payload,scope:'business',authorizeReplay:async actor=>{administrative(actor.session.user.role);}},async()=>work(await requirePostgresIdentity(this.db,this.schema,token,permission,undefined,true)));
  });
 }
 async create(token:string|undefined,payload:unknown,key:string|null){
  const identity=await requirePostgresIdentity(this.db,this.schema,token,'settings.edit');administrative(identity.session.user.role);
  const {fields,password}=postgresUserFields(payload,true);permittedOwner(identity.session.user.role,String(fields.role));const passwordHash=await hashLoginPassword(password!);
  return this.command(token,'settings.edit','user.create',credentialOperationPayload(payload),key,async scope=>{
   permittedOwner(scope.session.user.role,String(fields.role));await this.branch(fields.branch_id,fields.role);
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'user-email:'+fields.email]);
   if((await this.db.query(`SELECT 1 FROM ${this.q('users')} WHERE email=$1`,[fields.email])).rowCount)throw new HttpError(409,'این ایمیل قبلاً ثبت شده است.');
   const keys=Object.keys(fields),id=safePostgresInteger((await this.db.query(`INSERT INTO ${this.q('users')}(${keys.join(',')},password_hash) VALUES(${keys.map((_,i)=>'$'+(i+1)).join(',')},$${keys.length+1}) RETURNING id`,[...Object.values(fields),passwordHash])).rows[0].id);
   await postgresFinancialAudit(this.db,this.schema,{session:scope.session,branchId:fields.branch_id as number|null},'create','user',id,{name:fields.name,email:fields.email,role:fields.role});return {id,name:fields.name,email:fields.email,role:fields.role};
  });
 }
 private async branch(branch:unknown,role:unknown){if(branch==null){if(!['owner','admin'].includes(String(role)))throw new HttpError(400,'شعبه کاربر الزامی است.');return;}if(!(await this.db.query(`SELECT 1 FROM ${this.q('branches')} WHERE id=$1 AND is_active=1 FOR SHARE`,[pgId(branch)])).rowCount)throw new HttpError(400,'شعبه فعال معتبر انتخاب کنید.');}
 async patch(token:string|undefined,id:number,payload:unknown,key:string|null){
  pgId(id);const identity=await requirePostgresIdentity(this.db,this.schema,token,'settings.edit');administrative(identity.session.user.role);
  const {fields,password}=postgresUserFields(payload),passwordHash=password===undefined?undefined:await hashLoginPassword(password);
  return this.command(token,'settings.edit','user.update',{id,payload:credentialOperationPayload(payload)},key,async scope=>{
   const current=(await this.db.query(`SELECT id,role,branch_id,is_active FROM ${this.q('users')} WHERE id=$1 FOR UPDATE`,[id])).rows[0];if(!current)throw new HttpError(404,'کاربر یافت نشد.');
   permittedOwner(scope.session.user.role,String(current.role));const role=String(fields.role??current.role),branch=Object.hasOwn(fields,'branch_id')?fields.branch_id:current.branch_id,active=Number(fields.is_active??current.is_active);permittedOwner(scope.session.user.role,role);await this.branch(branch,role);
   if(current.role==='owner'&&(role!=='owner'||active!==1)&&!(await this.db.query(`SELECT 1 FROM ${this.q('users')} WHERE role='owner' AND is_active=1 AND id<>$1 LIMIT 1`,[id])).rowCount)throw new HttpError(409,'حداقل یک مالک فعال باید باقی بماند.');
   const updates={...fields,...(passwordHash?{password_hash:passwordHash}:{})},keys=Object.keys(updates);
   await this.db.query(`UPDATE ${this.q('users')} SET ${keys.map((name,index)=>name+'=$'+(index+1)).join(',')} WHERE id=$${keys.length+1}`,[...Object.values(updates),id]);
   if(passwordHash||['role','is_active','branch_id'].some(name=>Object.hasOwn(fields,name)))await this.db.query(`DELETE FROM ${this.q('sessions')} WHERE user_id=$1`,[id]);
   await postgresFinancialAudit(this.db,this.schema,{session:scope.session,branchId:branch==null?null:safePostgresInteger(branch)},'update','user',id,{fields:keys.map(name=>name==='password_hash'?'password':name)});return {ok:true};
  });
 }
 async permissions(token:string|undefined,branch:number|null,id?:number){
  const scope=await requirePostgresIdentity(this.db,this.schema,token,'team.view',branch);let userPerms:Record<string,unknown>[]=[];
  if(id!=null){const user=(await this.db.query(`SELECT branch_id FROM ${this.q('users')} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2)`,[pgId(id),scope.branchId])).rows[0];if(!user)throw new HttpError(404,'کاربر یافت نشد.');userPerms=(await this.db.query(`SELECT perm,effect FROM ${this.q('user_permissions')} WHERE user_id=$1 ORDER BY perm`,[id])).rows;}
  return {catalog:PERM_CATALOG,templates:PERM_TEMPLATES,userPerms};
 }
 async setPermissions(token:string|undefined,payload:unknown,key:string|null){
  const b=pgRecord(payload),id=pgId(b.user_id),allowed=new Set([...PERM_CATALOG.flatMap(g=>g.perms.map(p=>p.key)),...Object.values(PERM_TEMPLATES).flatMap(t=>t.perms)]),perms=b.perms;
  if(!Array.isArray(perms)||perms.length>200)throw new HttpError(400,'فهرست مجوزها معتبر نیست.');const names=new Set<string>();
  for(const raw of perms){const p=pgRecord(raw);if(typeof p.perm!=='string'||!allowed.has(p.perm)||!['allow','deny'].includes(String(p.effect))||names.has(p.perm))throw new HttpError(400,'مجوز تکراری یا نامعتبر است.');names.add(p.perm);}
  return this.command(token,'team.manage','user.permissions',payload,key,async scope=>{
   if(id===scope.session.user.id)throw new HttpError(403,'تغییر دسترسی حساب خودتان مجاز نیست.');
   const target=(await this.db.query(`SELECT role,branch_id FROM ${this.q('users')} WHERE id=$1 FOR UPDATE`,[id])).rows[0];if(!target)throw new HttpError(404,'کاربر یافت نشد.');permittedOwner(scope.session.user.role,String(target.role));
   await this.db.query(`DELETE FROM ${this.q('user_permissions')} WHERE user_id=$1`,[id]);for(const permission of perms)await this.db.query(`INSERT INTO ${this.q('user_permissions')}(user_id,perm,effect) VALUES($1,$2,$3)`,[id,permission.perm,permission.effect]);
   await this.db.query(`DELETE FROM ${this.q('sessions')} WHERE user_id=$1`,[id]);await postgresFinancialAudit(this.db,this.schema,{session:scope.session,branchId:target.branch_id==null?null:safePostgresInteger(target.branch_id)},'edit','user_permissions',id,{count:perms.length});return {done:true,count:perms.length};
  });
 }
}
