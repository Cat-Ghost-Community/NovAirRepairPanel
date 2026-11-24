import {HttpError} from '../http-error';
import {quantityValue,quantityMicro,adjustRialByPercent} from '../money';
import {pgId,pgMoney,pgRecord,pgText,nextPostgresNumber,scopeFor,postgresFinancialAudit} from './pg-customer-finance';
import {postgresRelation,authorizePostgresScope} from './postgres-auth';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresDurableOperation} from './postgres-operations';
import {movePostgresStock} from './postgres-inventory';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export function inventoryPriceChange(payload:unknown){
 const body=pgRecord(payload);let percent:number;try{percent=quantityValue(body.percent);}catch{throw new HttpError(400,'درصد معتبر لازم است.');}
 const direction=body.direction??'up',field=body.field??'price';if(percent<=0||percent>200||!['up','down'].includes(String(direction))||direction==='down'&&percent>100||!['price','purchase_price'].includes(String(field)))throw new HttpError(400,'درصد، جهت یا نوع قیمت معتبر نیست.');
 return {percent,direction:direction as 'up'|'down',field:field as 'price'|'purchase_price',category:pgText(body.category,160)};
}
export class PostgresInventoryTools{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(table:string)=>postgresRelation(this.schema,table);
 async page(token:string|undefined,branch:number|null){return this.db.transaction(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'inventory.edit',branch),locations=(await this.db.query(`SELECT id,name,is_default FROM ${this.q('inventory_locations')} WHERE ($1::bigint IS NULL OR branch_id=$1) ORDER BY id`,[actor.branchId])).rows.map(row=>({id:pgId(row.id),name:String(row.name),is_default:safePostgresInteger(row.is_default)})),categories=(await this.db.query(`SELECT DISTINCT category FROM ${this.q('parts')} WHERE is_active=1 AND category IS NOT NULL ORDER BY category`)).rows.map(row=>String(row.category));
  const parts=(await this.db.query(`SELECT p.id,p.name,p.quantity_precision,COALESCE(SUM(GREATEST(0,s.qty-s.reserved)) FILTER(WHERE $1::bigint IS NULL OR l.branch_id=$1),0) stock FROM ${this.q('parts')} p LEFT JOIN ${this.q('inventory_stock')} s ON s.part_id=p.id LEFT JOIN ${this.q('inventory_locations')} l ON l.id=s.location_id WHERE p.is_active=1 GROUP BY p.id ORDER BY p.name,p.id LIMIT 300`,[actor.branchId])).rows.map(row=>({id:pgId(row.id),name:String(row.name),quantity_precision:safePostgresInteger(row.quantity_precision),stock:quantityValue(row.stock)}));return {locations,categories,parts};
 },{isolation:'repeatable read',readOnly:true});}
 async run(token:string|undefined,branch:number|null,payload:unknown,key:string|null){
  const body=pgRecord(payload),q=this.q;
  if(body.action==='bulk_price'){
   const change=inventoryPriceChange(body),target=await scopeFor(this.db,this.schema,token,'inventory.edit',branch);
   return this.db.transaction(async()=>{
    await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'catalog-price-edits']);
    return postgresDurableOperation(this.db,this.schema,token??'',{permission:'inventory.edit',branchId:target,operation:'inventory_tools',scope:'business',legacyJsonResponse:true,key,payload:body},async actor=>{
     const selected=(await this.db.query(`SELECT id,${change.field} price FROM ${q('parts')} WHERE is_active=1 AND ($1::text IS NULL OR category=$1) ORDER BY id LIMIT 20001 FOR UPDATE`,[change.category])).rows;if(selected.length>20000)throw new HttpError(413,'برای تغییر بیش از بیست هزار کالا، دسته‌بندی انتخاب کنید.');
     const ids=selected.map(row=>pgId(row.id)),before=selected.map(row=>pgMoney(row.price??0));let after:number[];try{after=before.map(price=>adjustRialByPercent(price,change.percent,change.direction));}catch{throw new HttpError(409,'قیمت جدید خارج از محدوده دقیق است؛ هیچ قیمتی تغییر نکرد.');}
     await this.db.query(`WITH changed AS(UPDATE ${q('parts')} p SET ${change.field}=v.price FROM unnest($1::bigint[],$2::bigint[]) v(id,price) WHERE p.id=v.id RETURNING p.id) INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id,"before","after",branch_id) SELECT $5,'bulk_price_item','part',v.id,jsonb_build_object($6::text,v.old)::text,jsonb_build_object($6::text,v.price,'operation_key',$7::text)::text,$8 FROM unnest($1::bigint[],$3::bigint[],$4::bigint[]) v(id,old,price) JOIN changed c ON c.id=v.id`,[ids,after,before,after,actor.session.user.id,change.field,key,actor.branchId]);
     await this.db.query(`INSERT INTO ${q('audit_logs')}(user_id,action,entity,"after",branch_id) VALUES($1,'bulk_price','parts',$2,$3)`,[actor.session.user.id,JSON.stringify({...change,affected:selected.length}),actor.branchId]);return {affected:selected.length};
    });
   });
  }
  if(body.action!=='transfer')throw new HttpError(400,'عملیات انبار معتبر نیست.');
  const part=pgId(body.part_id),from=pgId(body.from_location),to=pgId(body.to_location);if(from===to)throw new HttpError(400,'انبار مبدا و مقصد باید متفاوت باشند.');let qty:number;try{qty=quantityValue(body.qty);}catch{throw new HttpError(400,'مقدار انتقال معتبر نیست.');}if(qty<=0)throw new HttpError(400,'مقدار انتقال باید مثبت باشد.');
  const identity=await requirePostgresIdentity(this.db,this.schema,token,'inventory.edit',branch),locations=(await this.db.query(`SELECT id,branch_id FROM ${q('inventory_locations')} WHERE id=ANY($1::bigint[]) ORDER BY id`,[[from,to]])).rows;
  if(locations.length!==2||locations.some(row=>row.branch_id==null||identity.branchId!=null&&safePostgresInteger(row.branch_id)!==identity.branchId))throw new HttpError(404,'انبار مجاز یافت نشد.');
  const source=pgId(locations.find(row=>pgId(row.id)===from)?.branch_id),destination=pgId(locations.find(row=>pgId(row.id)===to)?.branch_id);
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:'inventory.edit',branchId:source,operation:'inventory_tools',scope:'business',legacyJsonResponse:true,key,payload:body},async actor=>{
   const destinationActor=await authorizePostgresScope(this.db,this.schema,token??'','inventory.edit',destination,true);
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'inventory-part:'+part]);
   const warehouses=(await this.db.query(`SELECT id,branch_id FROM ${q('inventory_locations')} WHERE id=ANY($1::bigint[]) ORDER BY id FOR SHARE`,[[from,to]])).rows;
   if(warehouses.length!==2||warehouses.some(row=>pgId(row.branch_id)!==(pgId(row.id)===from?source:destination)))throw new HttpError(409,'مالکیت انبار تغییر کرده است؛ دوباره بررسی کنید.');
   const item=(await this.db.query(`SELECT avg_cost,quantity_precision FROM ${q('parts')} WHERE id=$1 AND is_active=1 FOR UPDATE`,[part])).rows[0];if(!item)throw new HttpError(404,'کالای فعال یافت نشد.');try{quantityMicro(qty,safePostgresInteger(item.quantity_precision));}catch{throw new HttpError(400,'دقت مقدار با واحد کالا سازگار نیست.');}
   const number=await nextPostgresNumber(this.db,this.schema,'inventory_transfer','TRF-'),id=pgId((await this.db.query(`INSERT INTO ${q('inventory_transfers')}(number,part_id,from_location,to_location,qty,branch_id,to_branch_id,user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,[number,part,from,to,qty,source,destination,actor.session.user.id])).rows[0].id),cost=pgMoney(item.avg_cost??0);
   const outgoing=await movePostgresStock(this.db,this.schema,{part_id:part,location_id:from,branch_id:source,qty:-qty,type:'transfer_out',unit_cost:cost,ref_type:'inventory_transfer',ref_id:id,user_id:actor.session.user.id,note:number},actor);
   await movePostgresStock(this.db,this.schema,{part_id:part,location_id:to,branch_id:destination,qty,type:'transfer_in',unit_cost:cost,extended_cost:outgoing.valued?outgoing.cost:undefined,ref_type:'inventory_transfer',ref_id:id,user_id:actor.session.user.id,note:number},destinationActor);
   await postgresFinancialAudit(this.db,this.schema,actor,'transfer','inventory_transfer',id,{number,from,to,qty,branch_id:source,to_branch_id:destination});return {done:true,id,number};
  });
 }
}
