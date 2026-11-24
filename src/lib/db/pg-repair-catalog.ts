import {HttpError} from '../http-error';
import {pgId,pgRecord,pgMoney} from './pg-customer-finance';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export type RepairCatalog='questions'|'templates'|'tariffs'|'services';
const tables={questions:'intake_questions',templates:'repair_templates',tariffs:'repair_tariffs',services:'services'} as const;
function text(value:unknown,max:number,required=false){if(value==null&&!required)return null;if(typeof value!=='string'||value.length>max||value.includes('\0')||required&&!value.trim())throw new HttpError(400,'متن کاتالوگ معتبر نیست.');return value.trim()||null;}
function integer(value:unknown,max=Number.MAX_SAFE_INTEGER){if(value===''||value==null)return null;const n=Number(value);if(!Number.isSafeInteger(n)||n<0||n>max)throw new HttpError(400,'عدد کاتالوگ معتبر نیست.');return n;}
function flag(value:unknown){if(![true,false,0,1].includes(value as boolean|number))throw new HttpError(400,'وضعیت معتبر نیست.');return value?1:0;}
function array(value:unknown,options=false){if(!Array.isArray(value)||value.length>1000||options&&value.some(item=>typeof item!=='string'||!item.trim()||item.length>300))throw new HttpError(400,'فهرست معتبر وارد کنید.');const json=JSON.stringify(value);if(json.length>64000)throw new HttpError(400,'فهرست بیش از حد بزرگ است.');return json;}
export function repairCatalogFields(kind:RepairCatalog,input:unknown,create=false){
 const b=pgRecord(input),fields:Record<string,string|number|null>={},set=(key:string,read:(value:unknown)=>string|number|null,fallback?:unknown)=>{if(create||Object.hasOwn(b,key))fields[key]=read(Object.hasOwn(b,key)?b[key]:fallback);};
 if(kind==='questions'){
  set('label',v=>text(v,500,true));set('type',v=>{if(!['text','textarea','select','boolean','number','date'].includes(String(v)))throw new HttpError(400,'نوع سؤال معتبر نیست.');return String(v);},'text');set('options',v=>array(v,true),[]);set('is_required',flag,false);set('show_on_receipt',flag,true);set('is_active',flag,true);set('sort',v=>integer(v)??0,0);
 }else if(kind==='templates'){
  set('name',v=>text(v,180,true));for(const key of ['device_type','brand','model','repair_type'])set(key,v=>text(v,100));set('problem',v=>text(v,4000));for(const key of ['services','parts'])set(key,v=>array(v),[]);set('est_duration_hours',v=>integer(v,100000));set('est_cost',v=>v==null||v===''?null:pgMoney(v));
 }else{
  if(kind==='services'){set('name',v=>text(v,180,true));set('category',v=>text(v,120),'عمومی');set('description',v=>text(v,4000));for(const key of ['price','cost'])set(key,v=>pgMoney(v??0),0);}
  else{set('device_type',v=>text(v,60,true));set('title',v=>text(v,160,true));set('brand',v=>text(v,60));set('notes',v=>text(v,300));set('labor_price',v=>pgMoney(v??0),0);}
  set('duration_min',v=>integer(v,1000000));set('warranty_days',v=>integer(v,36500)??0,90);set('is_active',flag,true);
 }
 if(!create&&!Object.keys(fields).length)throw new HttpError(400,'تغییری ارسال نشده است.');return fields;
}
const numeric=new Set(['id','price','cost','labor_price','duration_min','warranty_days','is_active','is_required','show_on_receipt','sort','created_by','updated_by','est_duration_hours','est_cost','use_count']);
function rows(values:Record<string,unknown>[]){if(values.length>2000)throw new HttpError(409,'کاتالوگ بیش از ظرفیت نمایش است؛ دسته‌بندی فهرست باید بررسی شود.');return values.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value!=null&&numeric.has(key)?safePostgresInteger(value as string):value])));}

export class PostgresRepairCatalog{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(table:string)=>postgresRelation(this.schema,table);
 async list(token:string|undefined,kind:RepairCatalog,query:URLSearchParams){
  return this.db.transaction(async()=>{
  await requirePostgresIdentity(this.db,this.schema,token,kind==='services'?'settings.view':'repairs.view');
  if(kind==='questions')return {questions:rows((await this.db.query(`SELECT * FROM ${this.q(tables[kind])} WHERE ($1::boolean OR is_active=1) ORDER BY sort,id LIMIT 2001`,[query.get('all')==='1'])).rows)};
  if(kind==='templates')return {templates:rows((await this.db.query(`SELECT * FROM ${this.q(tables[kind])} ORDER BY use_count DESC,name,id LIMIT 50`)).rows)};
  if(kind==='services')return {services:rows((await this.db.query(`SELECT * FROM ${this.q(tables[kind])} WHERE COALESCE(is_active,1)=1 ORDER BY category,name,id LIMIT 2001`)).rows)};
  const search=text(query.get('q')??'',200)??'',device=text(query.get('device_type')??'',60)??'',limit=integer(query.get('limit')??500,1000);if(!limit)throw new HttpError(400,'تعداد معتبر وارد کنید.');
  const tariffs=rows((await this.db.query(`SELECT * FROM ${this.q('repair_tariffs')} WHERE ($1::boolean OR is_active=1) AND ($2='' OR device_type=$2) AND ($3='' OR title ILIKE '%'||$3||'%' OR device_type ILIKE '%'||$3||'%' OR brand ILIKE '%'||$3||'%' OR notes ILIKE '%'||$3||'%') ORDER BY device_type,title,id LIMIT $4`,[query.get('include_inactive')==='1',device,search,limit])).rows);
  const device_types=(await this.db.query(`SELECT DISTINCT device_type FROM ${this.q('repair_tariffs')} WHERE is_active=1 ORDER BY device_type`)).rows.map(row=>String(row.device_type)),summary=(await this.db.query(`SELECT count(*)::text total,count(*) FILTER(WHERE is_active=1)::text active,COALESCE(AVG(labor_price) FILTER(WHERE is_active=1),0)::text avg_price FROM ${this.q('repair_tariffs')}`)).rows[0];
  return {tariffs,device_types,summary:{total:safePostgresInteger(summary.total),active:safePostgresInteger(summary.active),avg_price:Number(summary.avg_price)}};
  },{isolation:'repeatable read',readOnly:true});
 }
 async mutate(token:string|undefined,kind:RepairCatalog,method:'POST'|'PATCH'|'DELETE',payload:unknown,key:string|null,id?:number){
  const b=pgRecord(payload);return this.db.transaction(async()=>{
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'repair-catalog:'+kind]);
   const identity=await requirePostgresIdentity(this.db,this.schema,token,'settings.edit'),branch=(await this.db.query(`SELECT id FROM ${this.q('branches')} WHERE is_active=1 AND ($1::bigint IS NULL OR id=$1) ORDER BY id LIMIT 1`,[['owner','admin'].includes(identity.session.user.role)?null:identity.branchId])).rows[0];if(!branch)throw new HttpError(409,'شعبه فعال لازم است.');
   return postgresDurableOperation(this.db,this.schema,token??'',{permission:'settings.edit',branchId:safePostgresInteger(branch.id),operation:'catalog.'+kind+'.'+method.toLowerCase(),scope:'business',key,payload:{id:id??null,body:b}},async scope=>{
    await this.db.query("SELECT set_config('repaid.catalog_actor',$1,true)",[String(scope.session.user.id)]);const table=this.q(tables[kind]);
    if(kind==='questions'&&method==='PATCH'&&Array.isArray(b.order)){
     const order=b.order.map(pgId);if(order.length>2000||new Set(order).size!==order.length)throw new HttpError(400,'ترتیب سؤال‌ها معتبر نیست.');
     const all=(await this.db.query(`SELECT id FROM ${table} ORDER BY id FOR UPDATE`)).rows;if(all.length!==order.length||all.some(row=>!order.includes(safePostgresInteger(row.id))))throw new HttpError(409,'فهرست سؤال‌ها تغییر کرده است؛ دوباره دریافت کنید.');for(const [index,question]of order.entries())await this.db.query(`UPDATE ${table} SET sort=$1 WHERE id=$2`,[index+1,question]);return {done:true,count:order.length};
    }
    if(method==='POST'){
     const fields=repairCatalogFields(kind,b,true);if(kind==='tariffs')fields.created_by=scope.session.user.id;
     if(kind==='services'&&(await this.db.query(`SELECT 1 FROM ${table} WHERE name=$1`,[fields.name])).rowCount)throw new HttpError(409,'این خدمت قبلاً ثبت شده است.');
     const keys=Object.keys(fields),created=safePostgresInteger((await this.db.query(`INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map((_,index)=>'$'+(index+1)).join(',')}) RETURNING id`,Object.values(fields))).rows[0].id);return {id:created};
    }
    const target=pgId(id??b.id),current=(await this.db.query(`SELECT * FROM ${table} WHERE id=$1 FOR UPDATE`,[target])).rows[0];if(!current)throw new HttpError(404,'مورد یافت نشد.');
    if(method==='DELETE'){
     if(kind==='questions')await this.db.query(`UPDATE ${table} SET is_active=0 WHERE id=$1`,[target]);else{if(kind==='services'&&(await this.db.query(`SELECT 1 FROM ${this.q('ticket_items')} WHERE kind='service' AND ref_id=$1 LIMIT 1`,[target])).rowCount)throw new HttpError(409,'خدمت استفاده‌شده حذف نمی‌شود.');await this.db.query(`DELETE FROM ${table} WHERE id=$1`,[target]);}
     return kind==='questions'||kind==='templates'?{done:true}:{ok:true};
    }
    if(kind==='templates'){if(b.increment_use===true||b.increment_use===1)await this.db.query(`UPDATE ${table} SET use_count=use_count+1 WHERE id=$1`,[target]);else if(b.increment_use!==undefined&&b.increment_use!==false&&b.increment_use!==0)throw new HttpError(400,'افزایش شمارنده معتبر نیست.');return {done:true};}
    const fields=repairCatalogFields(kind,b);if(kind==='services'&&fields.name&&(await this.db.query(`SELECT 1 FROM ${table} WHERE name=$1 AND id<>$2`,[fields.name,target])).rowCount)throw new HttpError(409,'این خدمت قبلاً ثبت شده است.');if(kind==='tariffs'){fields.updated_by=scope.session.user.id;fields.updated_at=new Date().toISOString();}
    const keys=Object.keys(fields);await this.db.query(`UPDATE ${table} SET ${keys.map((name,index)=>name+'=$'+(index+1)).join(',')} WHERE id=$${keys.length+1}`,[...Object.values(fields),target]);return kind==='questions'?{done:true}:{ok:true};
   });
  });
 }
}
