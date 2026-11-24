import {createHash} from 'node:crypto';
import {HttpError} from '../http-error';
import {quantityMicro,multiplyRial} from '../money';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgId,pgMoney,pgRecord,scopeFor} from './pg-customer-finance';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {postgresCreatePurchaseOrder} from './pg-purchasing';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

function text(value:unknown,max:number,required=false){if(value==null&&!required)return null;if(typeof value!=='string'||value.includes('\0')||value.length>max||required&&!value.trim())throw new HttpError(400,'متن قلم خرید معتبر نیست.');return value.trim()||null;}
export function supplierListQuantity(value:unknown){
 if(typeof value!=='number'&&typeof value!=='string')throw new HttpError(400,'مقدار خرید معتبر نیست.');
 let micro:number;try{micro=quantityMicro(value);}catch{throw new HttpError(400,'دقت مقدار خرید معتبر نیست.');}if(micro<=0||micro>1000000000000)throw new HttpError(400,'مقدار خرید خارج از محدوده است.');
 return String(Math.floor(micro/1000000))+(micro%1000000?'.'+String(micro%1000000).padStart(6,'0').replace(/0+$/,''):'');
}
export function supplierListFields(payload:unknown,create=false){
 const b=pgRecord(payload),fields:Record<string,string|number|null>={},set=(key:string,read:(v:unknown)=>string|number|null,fallback?:unknown)=>{if(create||Object.hasOwn(b,key))fields[key]=read(Object.hasOwn(b,key)?b[key]:fallback);};
 set('name',v=>text(v,160,true));set('qty',supplierListQuantity,1);set('est_cost',v=>pgMoney(v??0),0);set('note',v=>text(v,300));
 set('priority',v=>{if(!['low','normal','urgent'].includes(String(v)))throw new HttpError(400,'اولویت معتبر نیست.');return String(v);},'normal');
 if(create){fields.part_id=b.part_id==null||b.part_id===''?null:pgId(b.part_id);fields.unit=text(b.unit,20);}
 else if(Object.hasOwn(b,'status')){if(!['pending','ordered','purchased','cancelled'].includes(String(b.status)))throw new HttpError(400,'وضعیت معتبر نیست.');fields.status=String(b.status);fields.done_at=['purchased','cancelled'].includes(fields.status)?new Date().toISOString():null;}
 if(!create&&!Object.keys(fields).length)throw new HttpError(400,'تغییری ارسال نشده است.');return fields;
}
const integer=new Set(['id','supplier_id','part_id','est_cost','branch_id','created_by','po_id']);
function present(row:Record<string,unknown>){return Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value!=null&&integer.has(key)?safePostgresInteger(value as string):key==='qty'?Number(supplierListQuantity(value)):value]));}

export class PostgresSupplierList{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(table:string)=>postgresRelation(this.schema,table);
 async list(token:string|undefined,branch:number|null,supplier:number,done=false,excel=false){
  pgId(supplier);return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'suppliers.view',branch),vendor=(await this.db.query(`SELECT id,name FROM ${this.q('suppliers')} WHERE id=$1`,[supplier])).rows[0];if(!vendor)throw new HttpError(404,'تأمین‌کننده یافت نشد.');
   const limit=excel?5000:1000,condition=done?(excel?"AND i.status!='cancelled'":''):"AND i.status IN ('pending','ordered')",args=[supplier,scope.branchId];
   const raw=(await this.db.query(`SELECT i.*,p.sku,u.name created_by_name FROM ${this.q('supplier_purchase_items')} i LEFT JOIN ${this.q('parts')} p ON p.id=i.part_id LEFT JOIN ${this.q('users')} u ON u.id=i.created_by WHERE i.supplier_id=$1 AND ($2::bigint IS NULL OR i.branch_id=$2) ${condition} ORDER BY ${excel?'':"CASE i.status WHEN 'pending' THEN 0 WHEN 'ordered' THEN 1 ELSE 2 END,"} CASE i.priority WHEN 'urgent' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,i.id DESC LIMIT $3`,[...args,limit+1])).rows;
   if(raw.length>limit)throw new HttpError(409,'لیست خرید بیش از ظرفیت یک خروجی است؛ لیست را بر اساس وضعیت تفکیک کنید.');
   const totals=(await this.db.query(`SELECT count(*) FILTER(WHERE status='pending') pending,count(*) FILTER(WHERE status='ordered') ordered,count(*) FILTER(WHERE status='purchased') purchased,COALESCE(SUM(round(est_cost::numeric*qty)) FILTER(WHERE status IN ('pending','ordered')),0)::text est_total FROM ${this.q('supplier_purchase_items')} WHERE supplier_id=$1 AND ($2::bigint IS NULL OR branch_id=$2)`,args)).rows[0];
   return {supplier:{id:supplier,name:String(vendor.name)},items:raw.map(present),summary:{pending:safePostgresInteger(totals.pending),ordered:safePostgresInteger(totals.ordered),purchased:safePostgresInteger(totals.purchased),est_total:String(totals.est_total)},actorId:scope.session.user.id,branchId:scope.branchId};
  },{isolation:'repeatable read',readOnly:true});
 }
 async mutate(token:string|undefined,branch:number|null,id:number,method:'POST'|'PATCH'|'DELETE',payload:unknown,key:string|null){
  pgId(id);const b=pgRecord(payload),target=method==='POST'?branch:await scopeFor(this.db,this.schema,token,'suppliers.manage',branch,{table:'supplier_purchase_items',id});
  if(!target)throw new HttpError(400,'شعبهٔ ثبت خرید را انتخاب کنید.');
  return this.db.transaction(async()=>{
   // The shared branch lock precedes actor and planning-row locks for every
   // create/edit/conversion, including requests from separate app processes.
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'supplier-list:'+target]);
   return postgresDurableOperation(this.db,this.schema,token??'',{permission:'suppliers.manage',branchId:target,operation:'supplier_list.'+method.toLowerCase(),key,payload:{id,body:b}},async actor=>{
    await this.db.query("SELECT set_config('repaid.supplier_list_actor',$1,true),set_config('repaid.supplier_list_permission','suppliers.manage',true)",[String(actor.session.user.id)]);
    if(method==='POST'){
     const fields=supplierListFields(b,true);await this.checkPart(fields.part_id,fields.qty);
     if(!(await this.db.query(`SELECT 1 FROM ${this.q('suppliers')} WHERE id=$1 AND is_archived=0 FOR SHARE`,[id])).rowCount)throw new HttpError(404,'تأمین‌کنندهٔ فعال یافت نشد.');
     const values={...fields,supplier_id:id,branch_id:target,created_by:actor.session.user.id},keys=Object.keys(values),created=safePostgresInteger((await this.db.query(`INSERT INTO ${this.q('supplier_purchase_items')}(${keys.join(',')}) VALUES(${keys.map((_,index)=>'$'+(index+1)).join(',')}) RETURNING id`,Object.values(values))).rows[0].id);return {id:created,ok:true};
    }
    const row=(await this.db.query(`SELECT * FROM ${this.q('supplier_purchase_items')} WHERE id=$1 AND branch_id=$2 FOR UPDATE`,[id,target])).rows[0];if(!row)throw new HttpError(404,'قلم لیست خرید یافت نشد.');
    if(method==='DELETE'){await this.db.query(`DELETE FROM ${this.q('supplier_purchase_items')} WHERE id=$1`,[id]);return {id,ok:true};}
    const fields=supplierListFields(b);if(Object.hasOwn(fields,'qty'))await this.checkPart(row.part_id,fields.qty);const keys=Object.keys(fields);await this.db.query(`UPDATE ${this.q('supplier_purchase_items')} SET ${keys.map((name,index)=>name+'=$'+(index+1)).join(',')} WHERE id=$${keys.length+1}`,[...Object.values(fields),id]);return {id,ok:true};
   });
  });
 }
 private async checkPart(part:unknown,qty:unknown){if(part==null)return;const row=(await this.db.query(`SELECT quantity_precision FROM ${this.q('parts')} WHERE id=$1 AND is_active=1 FOR SHARE`,[pgId(part)])).rows[0];if(!row)throw new HttpError(400,'کالای فعال یافت نشد.');try{quantityMicro(String(qty),safePostgresInteger(row.quantity_precision));}catch{throw new HttpError(400,'دقت مقدار با واحد کالا سازگار نیست.');}}
 async convert(token:string|undefined,branch:number|null,supplier:number,payload:unknown,key:string|null){
  pgId(supplier);const body=pgRecord(payload);if(!branch)throw new HttpError(400,'شعبهٔ سفارش را انتخاب کنید.');
  return this.db.transaction(async()=>{
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'supplier-list:'+branch]);
   return postgresDurableOperation(this.db,this.schema,token??'',{permission:'purchasing.manage',branchId:branch,operation:'supplier_list_convert',key,payload:{...body,supplier_id:supplier},legacyJsonResponse:true},async actor=>{
    const items=(await this.db.query(`SELECT id,part_id,name,qty,est_cost,priority FROM ${this.q('supplier_purchase_items')} WHERE supplier_id=$1 AND branch_id=$2 AND status IN ('pending','ordered') AND po_id IS NULL ORDER BY id LIMIT 201 FOR UPDATE`,[supplier,branch])).rows;
    if(!items.length)throw new HttpError(409,'قلم سفارش‌داده‌نشده‌ای وجود ندارد.');if(items.length>200)throw new HttpError(409,'هر سفارش حداکثر دویست قلم دارد.');
    const order=await postgresCreatePurchaseOrder(this.db,this.schema,token??'',branch,createHash('sha256').update('supplier-list-po\0'+key).digest('hex'),{supplier_id:supplier,send:true,items:items.map(item=>({part_id:item.part_id==null?null:safePostgresInteger(item.part_id),name:String(item.name),qty:supplierListQuantity(item.qty),unit_cost:pgMoney(item.est_cost)})),urgency:items.some(item=>item.priority==='urgent')?'urgent':'normal',expected_date:body.expected_date,expected_total:body.expected_total,notes:text(body.notes,2000)});
    await this.db.query("SELECT set_config('repaid.supplier_list_actor',$1,true),set_config('repaid.supplier_list_permission','purchasing.manage',true)",[String(actor.session.user.id)]);
    const ids=items.map(item=>safePostgresInteger(item.id));await this.db.query(`UPDATE ${this.q('supplier_purchase_items')} SET status='ordered',po_id=$1,done_at=NULL WHERE id=ANY($2::bigint[])`,[order.id,ids]);
    const total=pgMoney((await this.db.query(`SELECT total FROM ${this.q('purchase_orders')} WHERE id=$1`,[order.id])).rows[0].total);
    await this.db.query(`INSERT INTO ${this.q('audit_logs')}(user_id,action,entity,entity_id,"after",branch_id) VALUES($1,'convert','supplier_purchase_list',$2,$3,$4)`,[actor.session.user.id,supplier,JSON.stringify({po_id:order.id,item_ids:ids,total}),branch]);return {...order,count:items.length,total};
   });
  });
 }
}

/** Excel totals use the same per-line integer-rial rounding as purchase orders. */
export function supplierListLineTotal(cost:unknown,qty:unknown){try{return multiplyRial(pgMoney(cost),supplierListQuantity(qty));}catch(error){if(error instanceof HttpError)throw error;throw new HttpError(409,'جمع قلم خرید خارج از محدوده دقیق است.');}}
