import {HttpError} from '../http-error';
import {quantityValue,addQuantity} from '../money';
import {resolvePaging} from '../pagination';
import {pgId,pgText} from './pg-customer-finance';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import {postgresInventoryValue} from './postgres-inventory';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export type InventoryPartRow={id:number;name:string;sku:string|null;barcode:string|null;category:string|null;price:number|null;purchase_price:number|null;avg_cost:number|null;stock:number;min_stock:number|null;reorder_point:number|null;supplier_name:string|null;location:string|null;shelf:string|null;bin:string|null};
const integers=new Set(['id','price','purchase_price','avg_cost','track_serial','preferred_supplier_id','part_id','location_id','user_id','ref_id','source_line_id','unit_cost','extended_cost','carrying_value','reserved']);
const quantities=new Set(['stock','min_stock','reorder_point','max_stock','qty']);
function presentPart<T=Record<string,unknown>>(row:Record<string,unknown>){return Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value==null?null:integers.has(key)?safePostgresInteger(value as string):quantities.has(key)?quantityValue(value,true):value])) as T;}

export async function listPostgresPartChoices(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,search='',limit=100){
 const term=pgText(search,200)??'';if(!Number.isSafeInteger(limit)||limit<1||limit>200)throw new HttpError(400,'تعداد کالا معتبر نیست.');
 return db.transaction(async()=>{
  await requirePostgresIdentity(db,schema,token,'inventory.view',branch);
  const rows=(await db.query(`SELECT id,sku,barcode,name,unit,price,purchase_price,min_stock,reorder_point,track_serial,category FROM ${postgresRelation(schema,'parts')} WHERE is_active=1 AND ($1='' OR name ILIKE '%'||$1||'%' OR sku ILIKE '%'||$1||'%' OR barcode ILIKE '%'||$1||'%' OR category ILIKE '%'||$1||'%') ORDER BY name,id LIMIT $2`,[term,limit])).rows;
  return {parts:rows.map(presentPart)};
 },{isolation:'repeatable read'});
}
export async function searchPostgresPartStock(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,search=''){
 const term=pgText(search,200)??'',q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,'inventory.view',branch);
  const rows=(await db.query(`SELECT p.id,p.name,p.sku,p.barcode,p.price,p.category,COALESCE(SUM(s.qty),0) stock FROM ${q('parts')} p LEFT JOIN ${q('inventory_stock')} s ON s.part_id=p.id AND ($1::bigint IS NULL OR s.location_id IN(SELECT id FROM ${q('inventory_locations')} WHERE branch_id=$1)) WHERE p.is_active=1 AND ($2='' OR p.name ILIKE '%'||$2||'%' OR p.sku ILIKE '%'||$2||'%' OR p.barcode=$2) GROUP BY p.id ORDER BY p.name,p.id LIMIT 50`,[scope.branchId,term])).rows;
  return {parts:rows.map(presentPart)};
 },{isolation:'repeatable read'});
}
export async function pricePostgresPart(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number){
 pgId(id);const q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,'inventory.view',branch);
  const row=(await db.query(`SELECT p.id,p.name,p.sku,p.barcode,p.price,p.purchase_price,p.avg_cost,COALESCE((SELECT SUM(s.qty) FROM ${q('inventory_stock')} s JOIN ${q('inventory_locations')} l ON l.id=s.location_id WHERE s.part_id=p.id AND ($2::bigint IS NULL OR l.branch_id=$2)),0) stock FROM ${q('parts')} p WHERE p.id=$1 AND p.is_active=1`,[id,scope.branchId])).rows[0];
  if(!row)throw new HttpError(404,'کالا یافت نشد.');
  const price=safePostgresInteger(row.price??0),purchase=safePostgresInteger(row.purchase_price??0),average=safePostgresInteger(row.avg_cost??0);
  return {id:safePostgresInteger(row.id),name:String(row.name),sku:row.sku??row.barcode??null,price,purchase_price:purchase||average,avg_cost:average,stock:quantityValue(row.stock,true)};
 },{isolation:'repeatable read'});
}
export async function listPostgresInventory(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,query:Record<string,string|undefined>={}){
 const term=pgText(query.q,200)??'',category=pgText(query.category,120)??'',filter=query.filter??'',q=(name:string)=>postgresRelation(schema,name);
 if(!['','low','out'].includes(filter))throw new HttpError(400,'فیلتر موجودی معتبر نیست.');
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,'inventory.view',branch);
  const from=`FROM ${q('parts')} p LEFT JOIN ${q('suppliers')} s ON s.id=p.preferred_supplier_id LEFT JOIN ${q('inventory_stock')} stock ON stock.part_id=p.id AND ($1::bigint IS NULL OR stock.location_id IN(SELECT id FROM ${q('inventory_locations')} WHERE branch_id=$1)) WHERE p.is_active=1 AND ($2='' OR p.name ILIKE '%'||$2||'%' OR p.sku ILIKE '%'||$2||'%' OR p.barcode ILIKE '%'||$2||'%' OR p.compatibility ILIKE '%'||$2||'%') AND ($3='' OR p.category=$3) GROUP BY p.id,s.name`;
  const having=filter==='low'?' HAVING COALESCE(SUM(stock.qty),0)>0 AND COALESCE(SUM(stock.qty),0)<=COALESCE(p.reorder_point,p.min_stock,0)':filter==='out'?' HAVING COALESCE(SUM(stock.qty),0)=0':'';
  const values=[scope.branchId,term,category],total=safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM(SELECT p.id ${from}${having}) matches`,values)).rows[0].n),paging=resolvePaging(query,total);
  const rows=(await db.query(`SELECT p.*,s.name supplier_name,COALESCE(SUM(stock.qty),0) stock ${from}${having} ORDER BY p.name,p.id LIMIT $4 OFFSET $5`,[...values,paging.perPage,paging.offset])).rows;
  const categories=(await db.query(`SELECT DISTINCT category FROM ${q('parts')} WHERE category IS NOT NULL ORDER BY category`)).rows.map(row=>({category:String(row.category)}));
  return {...paging,parts:rows.map(presentPart) as InventoryPartRow[],categories,totalValue:await postgresInventoryValue(db,schema,scope.branchId)};
 },{isolation:'repeatable read'});
}

export async function detailPostgresPart(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number){
 pgId(id);const q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,'inventory.view',branch);
  const raw=(await db.query(`SELECT p.*,s.name supplier_name FROM ${q('parts')} p LEFT JOIN ${q('suppliers')} s ON s.id=p.preferred_supplier_id WHERE p.id=$1`,[id])).rows[0];if(!raw)return null;
  const stock=(await db.query(`SELECT st.*,l.name location_name FROM ${q('inventory_stock')} st JOIN ${q('inventory_locations')} l ON l.id=st.location_id WHERE st.part_id=$1 AND ($2::bigint IS NULL OR l.branch_id=$2) ORDER BY st.location_id`,[id,scope.branchId])).rows.map(row=>presentPart<{id:number;location_id:number;qty:number;reserved:number|null;carrying_value:number|null;location_name:string}>(row));
  const movements=(await db.query(`SELECT m.*,l.name location_name,u.name user_name FROM ${q('inventory_movements')} m LEFT JOIN ${q('inventory_locations')} l ON l.id=m.location_id LEFT JOIN ${q('users')} u ON u.id=m.user_id WHERE m.part_id=$1 AND ($2::bigint IS NULL OR m.branch_id=$2) ORDER BY m.created_at DESC,m.id DESC LIMIT 40`,[id,scope.branchId])).rows.map(row=>presentPart<{id:number;qty:number;type:string;ref_type:string|null;ref_id:number|null;note:string|null;user_name:string|null;location_name:string|null;created_at:string|null}>(row));
  const locations=(await db.query(`SELECT id,name FROM ${q('inventory_locations')} WHERE ($1::bigint IS NULL OR branch_id=$1) ORDER BY id`,[scope.branchId])).rows.map(row=>({id:safePostgresInteger(row.id),name:String(row.name)}));
  const ordered=(await db.query(`SELECT COALESCE(SUM(line.qty-line.received_qty),0) v FROM ${q('purchase_order_items')} line JOIN ${q('purchase_orders')} po ON po.id=line.po_id WHERE line.part_id=$1 AND po.status IN ('sent','partially_received') AND ($2::bigint IS NULL OR po.branch_id=$2)`,[id,scope.branchId])).rows[0].v;
  const part=presentPart(raw) as InventoryPartRow&{brand:string|null;compatibility:string|null;location:string|null;shelf:string|null;bin:string|null};
  return {p:part,stock,movements,locations,totalStock:stock.reduce((sum,row)=>addQuantity(sum,quantityValue(row.qty,true)),0),onOrder:{v:quantityValue(ordered)},margin:Number(part.price)>0?Math.round((Number(part.price)-Number(part.avg_cost??part.purchase_price))/Number(part.price)*100):0};
 },{isolation:'repeatable read'});
}
