import {HttpError} from '../http-error';
import {quantityValue,quantityMicro} from '../money';
import type {MovementType} from '../inventory';
import {pgId,pgMoney,pgRecord,pgText,nextPostgresNumber,postgresFinancialAudit,scopeFor} from './pg-customer-finance';
import {postgresDurableOperation} from './postgres-operations';
import {postgresRelation} from './postgres-auth';
import {movePostgresStock} from './postgres-inventory';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

function quantity(value:unknown,signed=false){try{return quantityValue(value,signed);}catch{throw new HttpError(400,'تعداد کالا معتبر نیست؛ حداکثر شش رقم اعشار مجاز است.');}}
export async function createPostgresPart(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,payload:unknown,key:unknown){
 const input=pgRecord(payload),name=pgText(input.name,200),target=await scopeFor(db,schema,token,'inventory.edit',branch),q=(name:string)=>postgresRelation(schema,name);
 if(!name)throw new HttpError(400,'نام کالا الزامی است.');
 const cost=pgMoney(input.purchase_price??0),price=pgMoney(input.price??0),opening=quantity(input.opening_qty??0),precision=input.quantity_precision??6;
 if(!Number.isInteger(precision)||Number(precision)<0||Number(precision)>6)throw new HttpError(400,'دقت تعداد باید عدد صحیح بین صفر تا شش باشد.');
 try{quantityMicro(opening,Number(precision));}catch{throw new HttpError(400,'تعداد افتتاحیه با دقت کالا سازگار نیست.');}
 if(opening>0&&input.purchase_price==null)throw new HttpError(400,'بهای واحد افتتاحیه الزامی است.');
 const minimum=quantity(input.min_stock??0),reorder=input.reorder_point==null?null:quantity(input.reorder_point),supplier=input.preferred_supplier_id==null||input.preferred_supplier_id===''?null:pgId(input.preferred_supplier_id),sku=pgText(input.sku,64);
 if(input.track_serial!=null&&!['boolean','number'].includes(typeof input.track_serial)||typeof input.track_serial==='number'&&![0,1].includes(input.track_serial))throw new HttpError(400,'وضعیت شماره سریال معتبر نیست.');
 return postgresDurableOperation(db,schema,token??'',{permission:'inventory.edit',branchId:target,operation:'part_create',scope:'business',legacyJsonResponse:true,key,payload},async scope=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[schema,'part-catalog-create']);
  if(supplier!=null&&!(await db.query(`SELECT id FROM ${q('suppliers')} WHERE id=$1 FOR SHARE`,[supplier])).rowCount)throw new HttpError(400,'تأمین‌کننده یافت نشد.');
  const code=sku??await nextPostgresNumber(db,schema,'part','PRT-');
  if((await db.query(`SELECT id FROM ${q('parts')} WHERE sku=$1 LIMIT 1`,[code])).rowCount)throw new HttpError(409,'کالایی با این کد قبلاً ثبت شده است.');
  const fields={sku:code,barcode:pgText(input.barcode,160),name,category:pgText(input.category,160),brand:pgText(input.brand,160),compatibility:pgText(input.compatibility,2000),description:pgText(input.description,4000),unit:pgText(input.unit,40)??'pcs',purchase_price:cost,price,min_stock:minimum,reorder_point:reorder,preferred_supplier_id:supplier,location:pgText(input.location,160)??'انبار',shelf:pgText(input.shelf,160),bin:pgText(input.bin,160),track_serial:input.track_serial?1:0,warranty_days:pgMoney(input.warranty_days??0),avg_cost:cost,quantity_precision:precision};
  const columns=Object.keys(fields),row=(await db.query(`INSERT INTO ${q('parts')}(${columns.map(c=>'"'+c+'"').join(',')}) VALUES(${columns.map((_,i)=>'$'+(i+1)).join(',')}) RETURNING id`,Object.values(fields))).rows[0],id=safePostgresInteger(row.id);
  if(opening>0)await movePostgresStock(db,schema,{part_id:id,qty:opening,type:'adjustment',unit_cost:cost,branch_id:target,user_id:scope.session.user.id,ref_type:'part_opening',ref_id:id,note:'افتتاحیهٔ صریح کالا'},scope);
  await postgresFinancialAudit(db,schema,scope,'create','part',id,{name,sku:code,purchase_price:cost,price,opening_qty:opening,branch_id:target,quantity_precision:precision});
  return {id};
 });
}

export async function changePostgresPartStock(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number,payload:unknown,key:unknown){
 pgId(id);const input=pgRecord(payload),type=String(input.type??'adjustment');
 const allowed:MovementType[]=['purchase','adjustment','damage','loss','supplier_return','warranty_return'];if(!allowed.includes(type as MovementType))throw new HttpError(400,'نوع گردش معتبر نیست؛ انتقال باید از ابزار انتقال دوطرفه انجام شود.');
 if(input.part_id!=null&&pgId(input.part_id)!==id)throw new HttpError(400,'کالای درخواست با مسیر تطبیق ندارد.');
 let qty=quantity(input.qty??0,true);if(['damage','loss','supplier_return'].includes(type)&&qty>0)qty=-qty;if(type==='purchase'&&qty<0)qty=-qty;
 if(qty===0)throw new HttpError(400,'تعداد نمی‌تواند صفر باشد.');
 const location=input.location_id==null?null:pgId(input.location_id),target=await scopeFor(db,schema,token,'inventory.edit',branch,location==null?undefined:{table:'inventory_locations',id:location}),cost=input.unit_cost==null?undefined:pgMoney(input.unit_cost),note=pgText(input.note,4000),q=(name:string)=>postgresRelation(schema,name);
 if(type==='purchase'&&cost==null)throw new HttpError(400,'بهای واقعی واحد کالای دریافتی را وارد کنید.');
 return postgresDurableOperation(db,schema,token??'',{permission:'inventory.edit',branchId:target,operation:'stock_movement',key,payload:{...input,part_id:id},legacyJsonResponse:true},async scope=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[schema,'inventory-part:'+id]);
  if(!(await db.query(`SELECT id FROM ${q('parts')} WHERE id=$1 AND is_active=1 FOR SHARE`,[id])).rowCount)throw new HttpError(404,'کالا یافت نشد.');
  await movePostgresStock(db,schema,{part_id:id,location_id:location,qty,type:type as MovementType,unit_cost:cost,note:note??undefined,user_id:scope.session.user.id,branch_id:target},scope);
  await postgresFinancialAudit(db,schema,scope,qty>0?'stock_in':'stock_out','part',id,{type,qty,note,branch_id:target,unit_cost:cost});return {ok:true};
 });
}
