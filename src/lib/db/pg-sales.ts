import {hasAccountRole} from '../auth-roles';
import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {multiplyRial,percentRial,quantityValue,quantityMicro,sumRial} from '../money';
import {postgresRelation} from './postgres-auth';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresDurableOperation} from './postgres-operations';
import {createPostgresReceiptInTransaction,exactQuantity,lockPostgresCustomerFunds,nextPostgresNumber,pgId,pgMoney,pgRecord,pgText,postgresFinancialAudit,scopeFor} from './pg-customer-finance';
import {capturePostgresFinancialDocument} from './postgres-financial-events';
import {movePostgresStock} from './postgres-inventory';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

type PosLine={kind:'part'|'service'|'labor';ref_id:number|null;name:string;qty:number;unit_price:number};
async function taxRate(db:PostgresDatabase,schema:string){const rows=(await db.query(`SELECT key,value FROM ${postgresRelation(schema,'settings')} WHERE key IN ('vat_enabled','tax_rate')`)).rows,map=new Map(rows.map(row=>[String(row.key),String(row.value)])),rate=map.get('vat_enabled')==='0'?'0':map.get('tax_rate')??'0';try{percentRial(100,rate);}catch{throw new HttpError(409,'تنظیمات مالیات معتبر نیست.');}return rate;}
export async function createPostgresSale(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,payload:unknown,key:string|null){
 const b=pgRecord(payload),target=await scopeFor(db,schema,token,'sales.create',branch??(b.expected_branch_id==null?null:pgId(b.expected_branch_id))),customer=b.customer_id==null?null:pgId(b.customer_id),method=b.method??'cash',q=(name:string)=>postgresRelation(schema,name);
 if(Object.keys(b).some(field=>!['customer_id','expected_branch_id','expected_total','method','discount','items'].includes(field)))throw new HttpError(400,'فیلد فروش معتبر نیست.');
 if(b.expected_branch_id!=null&&pgId(b.expected_branch_id)!==target)throw new HttpError(409,'شعبهٔ صندوق تغییر کرده است؛ سبد را دوباره بررسی کنید.');
 if(typeof method!=='string'||!['cash','card','transfer','other'].includes(method))throw new HttpError(400,'روش دریافت صندوق معتبر نیست.');
 if(!Array.isArray(b.items)||!b.items.length||b.items.length>200)throw new HttpError(400,'از یک تا دویست قلم فروش لازم است.');
 const input:PosLine[]=b.items.map(value=>{const row=pgRecord(value);if(Object.keys(row).some(field=>!['kind','ref_id','name','qty','unit_price','cost'].includes(field))||row.kind==='labor'&&row.ref_id!=null)throw new HttpError(400,'فیلد قلم فروش معتبر نیست.');if(row.cost!=null)pgMoney(row.cost);if(!['part','service','labor'].includes(String(row.kind)))throw new HttpError(400,'نوع قلم فروش معتبر نیست.');let qty:number;try{qty=quantityValue(row.qty);if(qty<=0||qty>1000000)throw Error();}catch{throw new HttpError(400,'مقدار فروش باید مثبت و دقیق باشد.');}const name=pgText(row.name,200);if(!name&&row.kind!=='part')throw new HttpError(400,'نام قلم فروش لازم است.');return {kind:row.kind as PosLine['kind'],ref_id:row.kind==='part'?pgId(row.ref_id):row.ref_id==null?null:pgId(row.ref_id),name:name??'',qty,unit_price:pgMoney(row.unit_price)};});
 return postgresDurableOperation(db,schema,token??'',{permission:'sales.create',branchId:target,operation:'pos_sale',key,payload:b,authorizeReplay:async()=>{await requirePostgresIdentity(db,schema,token,'payments.create',target);}},async actor=>{
  const current=await requirePostgresIdentity(db,schema,token,'payments.create',target),canEdit=hasPerm(current.permissions,'sales.edit');
  if(customer){await lockPostgresCustomerFunds(db,schema,customer);if(!(await db.query(`SELECT 1 FROM ${q('customers')} c JOIN ${q('customer_branch_access')} a ON a.customer_id=c.id AND a.branch_id=$2 WHERE c.id=$1 AND c.is_archived=0 FOR SHARE OF c`,[customer,target])).rowCount)throw new HttpError(404,'مشتری فعال این شعبه یافت نشد.');}
  const partIds=[...new Set(input.flatMap(line=>line.kind==='part'&&line.ref_id!=null?[line.ref_id]:[]))].sort((a,b)=>a-b);
  for(const part of partIds)await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[schema,'inventory-part:'+part]);
  const parts=(await db.query(`SELECT id,name,price,avg_cost,purchase_price,quantity_precision FROM ${q('parts')} WHERE id=ANY($1::bigint[]) AND is_active=1 ORDER BY id FOR UPDATE`,[partIds])).rows,services=(await db.query(`SELECT id,name,price FROM ${q('services')} WHERE id=ANY($1::bigint[]) AND is_active=1 ORDER BY id FOR SHARE`,[[...new Set(input.filter(line=>line.kind==='service'&&line.ref_id!=null).map(line=>line.ref_id))]])).rows;
  const lines=input.map(line=>{if(line.kind==='part'){const part=parts.find(part=>Number(part.id)===line.ref_id);if(!part)throw new HttpError(404,'کالای فعال فروش یافت نشد.');try{quantityMicro(line.qty,Number(part.quantity_precision));}catch{throw new HttpError(400,'دقت مقدار با واحد کالا سازگار نیست.');}if(line.unit_price!==pgMoney(part.price)&&!canEdit)throw new HttpError(403,'تغییر قیمت فروش به مجوز نیاز دارد.');return {...line,name:String(part.name)};}if(line.kind==='service'&&line.ref_id!=null){const service=services.find(service=>Number(service.id)===line.ref_id);if(!service)throw new HttpError(404,'خدمت فعال فروش یافت نشد.');if(line.unit_price!==pgMoney(service.price)&&!canEdit)throw new HttpError(403,'تغییر قیمت خدمت به مجوز نیاز دارد.');return {...line,name:String(service.name)};}return line;});
  const subtotal=sumRial(lines.map(line=>multiplyRial(line.unit_price,line.qty))),discount=pgMoney(b.discount??0);if(discount>subtotal)throw new HttpError(400,'تخفیف از فروش بیشتر است.');if(discount&&!canEdit)throw new HttpError(403,'تخفیف به مجوز ویرایش فروش نیاز دارد.');const tax=percentRial(subtotal-discount,await taxRate(db,schema)),total=sumRial([subtotal-discount,tax]);if(b.expected_total!=null&&pgMoney(b.expected_total)!==total)throw new HttpError(409,'جمع فروش تغییر کرده است؛ نرخ و سبد را تازه‌سازی کنید.');
  await db.query(`SELECT set_config('repaid.pos_actor',$1,true)`,[String(actor.session.user.id)]);
  const number=await nextPostgresNumber(db,schema,'sale','SAL-'),sale=(await db.query(`INSERT INTO ${q('sales')}(number,customer_id,branch_id,subtotal,discount,tax,total,paid,status,user_id,native_transaction_id) VALUES($1,$2,$3,$4,$5,$6,$7,0,'pending',$8,pg_current_xact_id()) RETURNING id`,[number,customer,target,subtotal,discount,tax,total,actor.session.user.id])).rows[0],id=pgId(sale.id);
  await db.query(`SELECT set_config('repaid.pos_sale',$1,true)`,[String(id)]);
  for(const line of lines){let cost=0;if(line.kind==='part'){const currentPart=(await db.query(`SELECT avg_cost,purchase_price FROM ${q('parts')} WHERE id=$1`,[line.ref_id])).rows[0];cost=pgMoney(currentPart.avg_cost??currentPart.purchase_price??0);}const item=(await db.query(`INSERT INTO ${q('sale_items')}(sale_id,kind,ref_id,name,qty,unit_price,cost,total,native_transaction_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,pg_current_xact_id()) RETURNING id`,[id,line.kind,line.ref_id,line.name,line.qty,line.unit_price,cost,multiplyRial(line.unit_price,line.qty)])).rows[0];if(line.kind==='part'&&line.ref_id)await movePostgresStock(db,schema,{part_id:line.ref_id,qty:-line.qty,type:'sale',ref_type:'sale',ref_id:id,source_line_id:pgId(item.id),user_id:actor.session.user.id,branch_id:target,unit_cost:cost,note:'POS sale '+number},actor);}
  if(total>0){if(customer)await createPostgresReceiptInTransaction(db,schema,actor,{customer_id:customer,sale_id:id,amount:total,method});else{const receiptNumber=await nextPostgresNumber(db,schema,'payment','PMT-'),receipt=(await db.query(`INSERT INTO ${q('payments')}(number,customer_id,sale_id,amount,method,branch_id,user_id,direction) VALUES($1,NULL,$2,$3,$4,$5,$6,'in') RETURNING id`,[receiptNumber,id,total,method,target,actor.session.user.id])).rows[0];await capturePostgresFinancialDocument(db,schema,'payment',pgId(receipt.id),'receipt',actor.session.user.id,target);await postgresFinancialAudit(db,schema,actor,'create','payment',pgId(receipt.id),{number:receiptNumber,sale_id:id,amount:total,method,branch_id:target});}}
  await db.query(`UPDATE ${q('sales')} SET paid=$2,status='completed' WHERE id=$1`,[id,total]);await capturePostgresFinancialDocument(db,schema,'sale',id,'sale',actor.session.user.id,target);await postgresFinancialAudit(db,schema,actor,'create','sale',id,{number,total,method,branch_id:target});
  if(customer)await db.query(`INSERT INTO ${q('customer_events')}(customer_id,type,title,user_id,branch_id) VALUES($1,'sale',$2,$3,$4)`,[customer,'فروش '+number,actor.session.user.id,target]);return {id,number,total};
 });
}
async function requirePosRead(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null){
 const scope=await requirePostgresIdentity(db,schema,token,'sales.view',branch),flag=(await db.query(`SELECT value FROM ${postgresRelation(schema,'settings')} WHERE key='flag:hide.prices'`)).rows[0];if(!['owner','admin'].includes(scope.session.user.role)&&(flag?flag.value==='1':scope.session.user.role==='technician'&&!hasAccountRole(scope.session.user,'sales')))throw new HttpError(403,'نمایش قیمت صندوق برای این حساب مجاز نیست.');return scope;
}
export async function readPostgresPosCatalog(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,search=''){
 const target=await scopeFor(db,schema,token,'sales.view',branch),term=pgText(search,200)??'',q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{await requirePosRead(db,schema,token,target);
  const parts=(await db.query(`SELECT p.id,p.name,p.sku,p.barcode,p.price,p.wholesale_price,p.price_type,p.category,p.avg_cost,COALESCE((SELECT sum(s.qty-s.reserved) FROM ${q('inventory_stock')} s JOIN ${q('inventory_locations')} l ON l.id=s.location_id WHERE s.part_id=p.id AND l.branch_id=$1),0) stock FROM ${q('parts')} p WHERE p.is_active=1 AND ($2='' OR p.name ILIKE '%'||$2||'%' OR p.sku ILIKE '%'||$2||'%' OR p.barcode=$2) ORDER BY p.name,p.id LIMIT 101`,[target,term])).rows,services=(await db.query(`SELECT id,name,price FROM ${q('services')} WHERE is_active=1 AND ($1='' OR name ILIKE '%'||$1||'%') ORDER BY name,id LIMIT 101`,[term])).rows,branchRow=(await db.query(`SELECT name FROM ${q('branches')} WHERE id=$1`,[target])).rows[0];
  return {branchId:target,branchName:String(branchRow.name),taxRate:Number(await taxRate(db,schema)),hasMore:parts.length>100||services.length>100,parts:parts.slice(0,100).map(row=>({...row,id:pgId(row.id),price:pgMoney(row.price),wholesale_price:row.wholesale_price==null?null:pgMoney(row.wholesale_price),avg_cost:pgMoney(row.avg_cost??0),stock:quantityValue(row.stock)})),services:services.slice(0,100).map(row=>({id:pgId(row.id),name:String(row.name),price:pgMoney(row.price)}))};
 },{isolation:'repeatable read',readOnly:true});
}
export async function listPostgresSales(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,page=1,query=''){
 if(!Number.isSafeInteger(page)||page<1||page>100000)throw new HttpError(400,'صفحهٔ فروش معتبر نیست.');
 const search=pgText(query,200)??'',q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  const scope=await requirePosRead(db,schema,token,branch);
  const rows=(await db.query(`SELECT s.*,c.first_name,c.last_name,c.company,
   (SELECT count(*) FROM ${q('sale_items')} WHERE sale_id=s.id) item_count
   FROM ${q('sales')} s LEFT JOIN ${q('customers')} c ON c.id=s.customer_id
   WHERE ($1::bigint IS NULL OR s.branch_id=$1)
   AND ($2='' OR strpos(lower(concat_ws(' ',s.number,c.company,c.first_name,c.last_name)),lower($2))>0)
   ORDER BY s.created_at DESC,s.id DESC LIMIT 101 OFFSET $3`,[scope.branchId,search,(page-1)*100])).rows;
  const fields=new Set(['id','customer_id','branch_id','subtotal','discount','tax','total','paid','user_id','item_count']);
  return {sales:rows.slice(0,100).map(row=>Object.fromEntries(Object.entries(row).filter(([key])=>key!=='native_transaction_id')
   .map(([key,value])=>[key,value==null?null:fields.has(key)?safePostgresInteger(value as string):value]))),page,hasMore:rows.length>100};
 },{isolation:'repeatable read',readOnly:true});
}

export async function readPostgresSale(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number){
 const q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  const scope=await requirePosRead(db,schema,token,branch);
  const sale=(await db.query(`SELECT s.id,s.number,s.created_at,s.customer_id,s.status,s.total,s.subtotal,s.discount,s.tax,s.paid,
   b.name branch_name,c.company,c.first_name,c.last_name FROM ${q('sales')} s
   LEFT JOIN ${q('branches')} b ON b.id=s.branch_id LEFT JOIN ${q('customers')} c ON c.id=s.customer_id
   WHERE s.id=$1 AND ($2::bigint IS NULL OR s.branch_id=$2)`,[pgId(id),scope.branchId])).rows[0];
  if(!sale)throw new HttpError(404,'فروش یافت نشد.');
  const lines=(await db.query(`SELECT id,name,qty,unit_price,total FROM ${q('sale_items')} WHERE sale_id=$1 ORDER BY id LIMIT 301`,[id])).rows;
  if(lines.length>300)throw new HttpError(409,'اقلام این فروش نیازمند بررسی مستقل است.');
  const invoice=hasPerm(scope.permissions,'invoices.view')?(await db.query(`SELECT id,number FROM ${q('invoices')} WHERE sale_id=$1 AND status<>'cancelled'
   AND ($2::bigint IS NULL OR branch_id=$2) ORDER BY id DESC LIMIT 1`,[id,scope.branchId])).rows[0]:null;
  const canCreateInvoice=invoice==null&&sale.customer_id!=null&&sale.status==='completed'&&hasPerm(scope.permissions,'invoices.view')&&hasPerm(scope.permissions,'invoices.create');
  return {
   id,number:String(sale.number),createdAt:String(sale.created_at),branchName:String(sale.branch_name??''),status:String(sale.status),
   customerName:String(sale.company||[sale.first_name,sale.last_name].filter(Boolean).join(' ')),
   total:pgMoney(sale.total),subtotal:pgMoney(sale.subtotal),discount:pgMoney(sale.discount),tax:pgMoney(sale.tax),paid:pgMoney(sale.paid),
   lines:lines.map(row=>({id:pgId(row.id),name:String(row.name),quantity:exactQuantity(row.qty),unitPrice:pgMoney(row.unit_price),total:pgMoney(row.total)})),
   invoice:invoice?{id:pgId(invoice.id),number:String(invoice.number??'')}:null,canCreateInvoice,
  };
 },{isolation:'repeatable read',readOnly:true});
}
