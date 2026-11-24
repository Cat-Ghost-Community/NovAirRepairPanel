import {HttpError} from '../http-error';
import {quantityMicro,quantityValue} from '../money';
import type {InventorySpreadsheetRow} from '../inventory-excel';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgId,pgMoney,scopeFor} from './pg-customer-finance';
import {postgresDurableOperation} from './postgres-operations';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export class PostgresInventoryExcel{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(name:string)=>postgresRelation(this.schema,name);
 async export(token:string|undefined,branch:number|null){return this.db.transaction(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'inventory.view',branch),rows=(await this.db.query(`SELECT p.id,p.barcode,p.name,p.category,p.unit,p.purchase_price,p.price,p.min_stock,COALESCE((SELECT SUM(s.qty) FROM ${this.q('inventory_stock')} s JOIN ${this.q('inventory_locations')} l ON l.id=s.location_id WHERE s.part_id=p.id AND ($1::bigint IS NULL OR l.branch_id=$1)),0) stock FROM ${this.q('parts')} p WHERE p.is_active=1 ORDER BY p.name,p.id LIMIT 20001`,[actor.branchId])).rows;
  if(rows.length>20000)throw new HttpError(413,'خروجی بیش از بیست هزار کالا نیازمند تفکیک است.');return {rows:rows.map(row=>({id:pgId(row.id),barcode:String(row.barcode??''),name:String(row.name),category:String(row.category??''),unit:String(row.unit??''),purchase_price:row.purchase_price==null?null:pgMoney(row.purchase_price),price:row.price==null?null:pgMoney(row.price),min_stock:row.min_stock==null?null:quantityValue(row.min_stock),stock:quantityValue(row.stock)})),actorId:actor.session.user.id,branchId:actor.branchId};
 },{isolation:'repeatable read',readOnly:true});}
 async import(token:string|undefined,branch:number|null,rows:InventorySpreadsheetRow[],identity:{sha256:string;bytes:number},key:string|null){
  if(rows.length>20000||!/^[a-f0-9]{64}$/.test(identity.sha256)||!Number.isSafeInteger(identity.bytes)||identity.bytes<0)throw new HttpError(400,'هویت فایل معتبر نیست.');
  const target=await scopeFor(this.db,this.schema,token,'inventory.edit',branch),ids=rows.flatMap(row=>row.id==null?[]:[row.id]);if(new Set(ids).size!==ids.length)throw new HttpError(400,'شناسهٔ کالا در اکسل تکرار شده است.');
  return this.db.transaction(async()=>{
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'catalog-price-edits']);
   return postgresDurableOperation(this.db,this.schema,token??'',{permission:'inventory.edit',branchId:target,operation:'inventory_excel_import',scope:'business',key,payload:identity},async actor=>{
    const current=(await this.db.query(`SELECT id,purchase_price,price,min_stock,barcode,quantity_precision FROM ${this.q('parts')} WHERE id=ANY($1::bigint[]) ORDER BY id FOR UPDATE`,[ids])).rows,byId=new Map(current.map(row=>[pgId(row.id),row])),updates:{id:number;purchase_price:number|null;price:number|null;min_stock:number|null;barcode:string|null;before:Record<string,unknown>}[]=[];let skipped=0;
    for(const row of rows){const before=row.id==null?undefined:byId.get(row.id);if(!before){skipped++;continue;}
     // Validate every row before writing any row. Stock is deliberately absent:
     // physical quantity can change only through its real inventory documents.
     if(row.purchase_price!=null)pgMoney(row.purchase_price);if(row.price!=null)pgMoney(row.price);if(row.min_stock!=null)try{quantityMicro(row.min_stock,safePostgresInteger(before.quantity_precision));}catch{throw new HttpError(400,`ردیف ${row.row}: حداقل موجودی با دقت کالا سازگار نیست.`);}
     if(row.barcode!=null&&(row.barcode.length>160||row.barcode.includes('\0')))throw new HttpError(400,`ردیف ${row.row}: بارکد معتبر نیست.`);
     updates.push({id:pgId(before.id),purchase_price:row.purchase_price,price:row.price,min_stock:row.min_stock,barcode:row.barcode,before:{purchase_price:before.purchase_price,price:before.price,min_stock:before.min_stock,barcode:before.barcode}});
    }
    await this.db.query(`WITH input AS(SELECT * FROM jsonb_to_recordset($1::jsonb) v(id bigint,purchase_price bigint,price bigint,min_stock numeric,barcode text,"before" jsonb)),changed AS(UPDATE ${this.q('parts')} p SET purchase_price=COALESCE(v.purchase_price,p.purchase_price),price=COALESCE(v.price,p.price),min_stock=COALESCE(v.min_stock,p.min_stock),barcode=COALESCE(v.barcode,p.barcode) FROM input v WHERE p.id=v.id RETURNING p.id,p.purchase_price,p.price,p.min_stock,p.barcode) INSERT INTO ${this.q('audit_logs')}(user_id,action,entity,entity_id,"before","after",branch_id) SELECT $2,'import_item','part',c.id,v."before"::text,(to_jsonb(c)||jsonb_build_object('file_sha256',$3::text))::text,$4 FROM changed c JOIN input v ON v.id=c.id`,[JSON.stringify(updates),actor.session.user.id,identity.sha256,target]);
    await this.db.query(`INSERT INTO ${this.q('audit_logs')}(user_id,action,entity,"after",branch_id) VALUES($1,'import','parts',$2,$3)`,[actor.session.user.id,JSON.stringify({updated:updates.length,skipped,...identity}),target]);return {ok:true,updated:updates.length,skipped,errors:[]};
   });
  });
 }
}
