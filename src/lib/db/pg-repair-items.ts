import {HttpError} from '../http-error';
import {multiplyRial,quantityValue} from '../money';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {postgresRepairAccess} from './pg-repair-workflow';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgId,pgMoney,pgRecord,pgText} from './pg-customer-finance';
import {movePostgresStock} from './postgres-inventory';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export async function mutatePostgresRepairItems(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number,payload:unknown,key:string|null,removeId?:number){
 const b=pgRecord(payload),q=(name:string)=>postgresRelation(schema,name),initial=await postgresRepairAccess(db,schema,token,branch,pgId(id),{permission:'repairs.parts.add'}),target=pgId(initial.ticket.branch_id),operation=removeId==null?'repair.items.add':'repair.items.remove';if(removeId!=null)pgId(removeId);
 const input=removeId==null?(b.items===undefined?[b]:b.items):[];if(!Array.isArray(input)||removeId==null&&(!input.length||input.length>100))throw new HttpError(400,'از یک تا صد قلم معتبر انتخاب کنید.');
 return postgresDurableOperation(db,schema,token??'',{permission:'repairs.parts.add',branchId:target,operation,key,payload:{ticket_id:id,...b,...(removeId==null?{}:{item_id:removeId})},authorizeReplay:async()=>{await postgresRepairAccess(db,schema,token,target,id,{permission:'repairs.parts.add'});}},async scope=>{
  const {ticket}=await postgresRepairAccess(db,schema,token,target,id,{permission:'repairs.parts.add',mutation:true,lock:true,scope});
  if(ticket.delivered_at||ticket.status_category==='closed'||['Cancelled','Delivered'].includes(String(ticket.status_name)))throw new HttpError(409,'پروندهٔ بسته به اصلاح مستند نیاز دارد.');
  if((await db.query(`SELECT 1 FROM ${q('invoices')} WHERE ticket_id=$1 AND status!='cancelled' LIMIT 1`,[id])).rowCount)throw new HttpError(409,'ابتدا فاکتور فعال را از مسیر مجاز اصلاح یا لغو کنید.');
  const managed=(await db.query(`SELECT stage FROM ${q('managed_repair_cases')} WHERE ticket_id=$1 FOR SHARE`,[id])).rows[0];
  if(managed&&(managed.stage!=='diagnosis'||scope.session.user.role!=='owner'&&![ticket.technician_id,ticket.technician2_id].includes(String(scope.session.user.id))))throw new HttpError(409,'ویرایش هزینه فقط در مرحلهٔ عیب‌یابی و توسط تعمیرکار مسئول مجاز است.');
  await db.query(`SELECT set_config('repaid.item_actor',$1,true),set_config('repaid.item_action',$2,true)`,[String(scope.session.user.id),removeId==null?'add':'remove']);
  if(removeId!=null){
   const item=(await db.query(`SELECT * FROM ${q('ticket_items')} WHERE id=$1 AND ticket_id=$2 FOR UPDATE`,[removeId,id])).rows[0];if(!item)throw new HttpError(404,'قلم یافت نشد.');if(Number(item.consumed)!==0)throw new HttpError(409,'قلم مصرف‌شده قابل حذف نیست؛ برگشت مستند لازم است.');
   if(item.kind==='part'&&(await db.query(`SELECT 1 FROM ${q('inventory_movements')} WHERE part_id=$1 AND qty<0 AND ((ref_type='ticket_item' AND ref_id=$2) OR (ref_type='ticket' AND ref_id=$3)) LIMIT 1`,[item.ref_id,removeId,id])).rowCount)throw new HttpError(409,'خروج واقعی قطعه وجود دارد؛ برگشت فیزیکی مستقل لازم است.');
   await db.query(`DELETE FROM ${q('ticket_items')} WHERE id=$1`,[removeId]);return {ok:true,item_id:removeId,ticket_id:id};
  }
  const ids:number[]=[];
  for(const value of input){const line=pgRecord(value),kind=line.kind??(line.name!=null?'labor':'');if(!['part','service','labor'].includes(String(kind)))throw new HttpError(400,'نوع قلم معتبر نیست.');let qty:number;try{qty=quantityValue(line.qty??1);}catch{throw new HttpError(400,'تعداد قلم معتبر نیست.');}if(qty<=0||qty>1000000)throw new HttpError(400,'تعداد قلم معتبر نیست.');
   let ref=line.ref_id==null?null:pgId(line.ref_id),name=pgText(line.name,200)??'',price=line.unit_price==null?0:pgMoney(line.unit_price),cost=0,warranty=0;
   if(line.tariff_id!=null){if(kind!=='labor'||ref!=null)throw new HttpError(400,'مرجع تعرفه معتبر نیست.');ref=pgId(line.tariff_id);const row=(await db.query(`SELECT title,brand,labor_price,warranty_days FROM ${q('repair_tariffs')} WHERE id=$1 AND is_active=1 FOR SHARE`,[ref])).rows[0];if(!row)throw new HttpError(404,'تعرفه یافت نشد.');const expected=pgMoney(row.labor_price);if(line.unit_price!=null&&price!==expected)await requirePostgresIdentity(db,schema,token,'invoices.edit',target);price=line.unit_price==null?expected:price;name=String(row.title)+(row.brand?' ('+row.brand+')':'');warranty=safePostgresInteger(row.warranty_days??0);
   }else if(kind!=='labor'){if(ref==null)throw new HttpError(400,'مرجع کالا یا خدمت الزامی است.');const row=(await db.query(`SELECT * FROM ${q(kind==='part'?'parts':'services')} WHERE id=$1 AND is_active=1 FOR SHARE`,[ref])).rows[0];if(!row)throw new HttpError(404,'کالا یا خدمت یافت نشد.');const expected=pgMoney(row.price);if(line.unit_price!=null&&price!==expected)await requirePostgresIdentity(db,schema,token,'invoices.edit',target);price=line.unit_price==null?expected:price;name=String(row.name);cost=pgMoney(kind==='part'?row.avg_cost??row.purchase_price??0:row.cost??0);warranty=safePostgresInteger(row.warranty_days??0);
   }else{if(!name||line.unit_price==null)throw new HttpError(400,'شرح و مبلغ صریح اجرت الزامی است.');warranty=Number(line.warranty_days??0);}
   if(!Number.isSafeInteger(warranty)||warranty<0||warranty>36500||name.length>200)throw new HttpError(400,'شرح یا مدت ضمانت معتبر نیست.');multiplyRial(price,qty);multiplyRial(cost,qty);
   const item=(await db.query(`INSERT INTO ${q('ticket_items')}(ticket_id,kind,ref_id,name,qty,unit_price,cost,warranty_days,added_by,consumed,native_transaction_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,pg_current_xact_id()) RETURNING id`,[id,kind,ref,name,qty,price,cost,warranty,scope.session.user.id,managed?0:1])).rows[0],itemId=pgId(item.id);ids.push(itemId);
   if(kind==='part'&&!managed)await movePostgresStock(db,schema,{part_id:pgId(ref),qty:-qty,type:'repair_consumption',ref_type:'ticket_item',ref_id:itemId,unit_cost:cost,user_id:scope.session.user.id,branch_id:target,note:'مصرف قطعهٔ پذیرش '+id},scope);
  }
  return {ok:true,item_ids:ids,ticket_id:id};
 });
}
