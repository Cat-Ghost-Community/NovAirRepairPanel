import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {resolvePaging} from '../pagination';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgDay,pgId,pgMoney,pgRecord,pgText} from './pg-customer-finance';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

const integer=new Set(['id','part_id','supplier_id','location_id','sale_id','ticket_id','cost']);
function present(rows:Record<string,unknown>[]){return rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value!=null&&integer.has(key)?safePostgresInteger(value as string):value])));}
export function serialMetadata(payload:unknown){
 const body=pgRecord(payload),serial=pgText(body.serial,200);if(!serial)throw new HttpError(400,'شمارهٔ سریال الزامی است.');if(body.status!=null&&body.status!=='in_stock')throw new HttpError(409,'وضعیت اولیه باید در انبار باشد.');
 return {part_id:pgId(body.part_id),serial,imei:pgText(body.imei,200),batch:pgText(body.batch,200),warranty_until:body.warranty_until?pgDay(body.warranty_until):null,supplier_id:body.supplier_id==null?null:pgId(body.supplier_id),purchase_date:body.purchase_date?pgDay(body.purchase_date):new Date().toISOString().slice(0,10),cost:body.cost==null?null:pgMoney(body.cost)};
}
export class PostgresSerials{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(name:string)=>postgresRelation(this.schema,name);
 private from=()=>`FROM ${this.q('serialized_parts')} s JOIN ${this.q('parts')} p ON p.id=s.part_id LEFT JOIN ${this.q('inventory_locations')} l ON l.id=s.location_id LEFT JOIN ${this.q('suppliers')} sup ON sup.id=s.supplier_id LEFT JOIN ${this.q('sales')} sale ON sale.id=s.sale_id LEFT JOIN ${this.q('customers')} c ON c.id=sale.customer_id LEFT JOIN ${this.q('repair_tickets')} t ON t.id=s.ticket_id`;
 async list(token:string|undefined,branch:number|null,sp:URLSearchParams){return this.db.transaction(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'inventory.view',branch),search=pgText(sp.get('q'),200)??'',where=`($1::bigint IS NULL OR COALESCE(l.branch_id,t.branch_id,sale.branch_id)=$1) AND ($2='' OR s.serial ILIKE '%'||$2||'%' OR s.imei ILIKE '%'||$2||'%' OR p.name ILIKE '%'||$2||'%') AND ($3='' OR s.status=$3) AND ($4::bigint IS NULL OR s.part_id=$4)`,args=[actor.branchId,search,sp.get('status')??'',sp.has('part_id')?pgId(sp.get('part_id')):null],total=safePostgresInteger((await this.db.query(`SELECT count(*) n ${this.from()} WHERE ${where}`,args)).rows[0].n),paging=resolvePaging(sp,total,50);
  const serials=present((await this.db.query(`SELECT s.*,p.name part_name,p.sku part_code,l.name location_name,sup.name supplier_name,concat_ws(' ',c.first_name,c.last_name) buyer_name,t.number ticket_number ${this.from()} WHERE ${where} ORDER BY s.created_at DESC,s.id DESC LIMIT $5 OFFSET $6`,[...args,paging.perPage,paging.offset])).rows),stats=(await this.db.query(`SELECT s.status,count(*) c ${this.from()} WHERE ($1::bigint IS NULL OR COALESCE(l.branch_id,t.branch_id,sale.branch_id)=$1) GROUP BY s.status`,[actor.branchId])).rows.map(row=>({status:String(row.status),c:safePostgresInteger(row.c)}));return {serials,stats,...paging};
 },{isolation:'repeatable read',readOnly:true});}
 async page(token:string|undefined,branch:number|null){return this.db.transaction(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'inventory.view',branch),parts=(await this.db.query(`SELECT id,name,sku part_code FROM ${this.q('parts')} WHERE track_serial=1 ORDER BY name,id LIMIT 500`)).rows.map(row=>({id:pgId(row.id),name:String(row.name),part_code:row.part_code==null?null:String(row.part_code)})),locations=(await this.db.query(`SELECT id,name FROM ${this.q('inventory_locations')} WHERE ($1::bigint IS NULL OR branch_id=$1) ORDER BY name,id`,[actor.branchId])).rows.map(row=>({id:pgId(row.id),name:String(row.name)})),suppliers=(await this.db.query(`SELECT id,name FROM ${this.q('suppliers')} ORDER BY name,id`)).rows.map(row=>({id:pgId(row.id),name:String(row.name)}));
  const total={c:safePostgresInteger((await this.db.query(`SELECT count(*) n ${this.from()} WHERE ($1::bigint IS NULL OR COALESCE(l.branch_id,t.branch_id,sale.branch_id)=$1)`,[actor.branchId])).rows[0].n)};return {parts,locations,suppliers,total,canEdit:hasPerm(actor.permissions,'inventory.edit'),branch:actor.branchId};
 },{isolation:'repeatable read',readOnly:true});}
 async mutate(token:string|undefined,branch:number|null,method:'POST'|'PATCH',payload:unknown,key:string|null){
  const body=pgRecord(payload),actor=await requirePostgresIdentity(this.db,this.schema,token,'inventory.edit',branch);let target:number,location:number,id:number|null=null;
  if(method==='POST'){
   const row=body.location_id==null?(await this.db.query(`SELECT id,branch_id FROM ${this.q('inventory_locations')} WHERE branch_id=$1 ORDER BY is_default DESC,id LIMIT 1`,[actor.branchId??actor.session.user.branch_id])).rows[0]:(await this.db.query(`SELECT id,branch_id FROM ${this.q('inventory_locations')} WHERE id=$1`,[pgId(body.location_id)])).rows[0];if(!row?.branch_id)throw new HttpError(400,'انبار دارای شعبه را انتخاب کنید.');location=pgId(row.id);target=pgId(row.branch_id);
  }else{
   id=pgId(body.id);const row=(await this.db.query(`SELECT s.location_id,l.branch_id FROM ${this.q('serialized_parts')} s JOIN ${this.q('inventory_locations')} l ON l.id=s.location_id WHERE s.id=$1`,[id])).rows[0];if(!row?.branch_id)throw new HttpError(404,'سریال دارای انبار معتبر یافت نشد.');location=pgId(row.location_id);target=pgId(row.branch_id);
  }
  if(actor.branchId!=null&&actor.branchId!==target)throw new HttpError(404,'سریال یا انبار در شعبهٔ مجاز یافت نشد.');
  return this.db.transaction(async()=>{
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'serial-branch:'+target]);
   return postgresDurableOperation(this.db,this.schema,token??'',{permission:'inventory.edit',branchId:target,scope:'business',operation:method==='POST'?'serial_create':'serial_sell',legacyJsonResponse:method==='POST',key,payload:body},async scope=>{
    if(!(await this.db.query(`SELECT 1 FROM ${this.q('inventory_locations')} WHERE id=$1 AND branch_id=$2 FOR SHARE`,[location,target])).rowCount)throw new HttpError(409,'مالکیت انبار تغییر کرده است.');await this.db.query("SELECT set_config('repaid.serial_actor',$1,true)",[String(scope.session.user.id)]);
    if(method==='POST'){
     const fields=serialMetadata(body);if(!(await this.db.query(`SELECT 1 FROM ${this.q('parts')} WHERE id=$1 AND is_active=1 FOR SHARE`,[fields.part_id])).rowCount)throw new HttpError(404,'کالای فعال یافت نشد.');if(fields.supplier_id!=null&&!(await this.db.query(`SELECT 1 FROM ${this.q('suppliers')} WHERE id=$1 FOR SHARE`,[fields.supplier_id])).rowCount)throw new HttpError(404,'تأمین‌کننده یافت نشد.');
     await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'serial-identity:'+fields.serial]);if((await this.db.query(`SELECT 1 FROM ${this.q('serialized_parts')} WHERE serial=$1`,[fields.serial])).rowCount)throw new HttpError(409,'این سریال قبلاً ثبت شده است.');
     const values={...fields,location_id:location,status:'in_stock'},names=Object.keys(values),created=pgId((await this.db.query(`INSERT INTO ${this.q('serialized_parts')}(${names.join(',')}) VALUES(${names.map((_,index)=>'$'+(index+1)).join(',')}) RETURNING id`,Object.values(values))).rows[0].id);return {id:created};
    }
    if(body.action!=='sell')throw new HttpError(409,'وضعیت سریال باید از سند اصلی فروش، مصرف یا مرجوعی تغییر کند.');const sale=pgId(body.sale_id),serial=(await this.db.query(`SELECT * FROM ${this.q('serialized_parts')} WHERE id=$1 AND location_id=$2 FOR UPDATE`,[id,location])).rows[0];if(!serial)throw new HttpError(404,'سریال یافت نشد.');
    const source=(await this.db.query(`SELECT id FROM ${this.q('sales')} WHERE id=$1 AND branch_id=$2 AND status IN ('completed','credit') FOR SHARE`,[sale,target])).rows[0];if(!source)throw new HttpError(409,'فروش معتبر این شعبه یافت نشد.');if(serial.status==='sold'&&pgId(serial.sale_id)===sale)return {done:true,duplicate:true};if(serial.status!=='in_stock'||serial.sale_id!=null)throw new HttpError(409,'فقط سریال در انبار قابل تخصیص به فروش است.');
    const proof=(await this.db.query(`SELECT COALESCE(SUM(-qty),0)>=(SELECT count(*)+1 FROM ${this.q('serialized_parts')} WHERE sale_id=$1 AND part_id=$2 AND location_id=$3) allowed FROM ${this.q('inventory_movements')} WHERE ref_type='sale' AND ref_id=$1 AND part_id=$2 AND location_id=$3 AND type='sale' AND qty<0`,[sale,serial.part_id,location])).rows[0];if(proof.allowed!==true)throw new HttpError(409,'خروج واقعی کالا ظرفیت سریال دیگری ندارد.');
    await this.db.query(`UPDATE ${this.q('serialized_parts')} SET status='sold',sale_id=$1 WHERE id=$2`,[sale,id]);return {done:true,duplicate:false};
   });
  });
 }
}
