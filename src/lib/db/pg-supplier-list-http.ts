import type {NextRequest} from 'next/server';
import * as XLSX from 'xlsx';
import {readRequestJson} from '../request-json';
import {pgId} from './pg-customer-finance';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {postgresRelation} from './postgres-auth';
import {PostgresSupplierList,supplierListLineTotal} from './pg-supplier-list';

export async function postgresSupplierListHttp(req:NextRequest,id:string,kind:'list'|'item'|'convert'|'excel'='list'){
 try{
  const write=!['GET','HEAD'].includes(req.method),permission=kind==='convert'?'purchasing.manage':write?'suppliers.manage':'suppliers.view',ctx=await postgresFinancialRequest(req,permission),repo=new PostgresSupplierList(ctx.database,ctx.schema),target=pgId(id);
  if(write){const body=req.method==='DELETE'?{}:await readRequestJson(req);return Response.json(kind==='convert'?await repo.convert(ctx.token,ctx.branchId,target,body,req.headers.get('idempotency-key')):await repo.mutate(ctx.token,ctx.branchId,target,req.method as 'POST'|'PATCH'|'DELETE',body,req.headers.get('idempotency-key')),{headers:{'Cache-Control':'no-store'}});}
  const result=await repo.list(ctx.token,ctx.branchId,target,req.nextUrl.searchParams.get('done')==='1',kind==='excel');
  if(kind!=='excel')return Response.json({items:result.items,summary:result.summary},{headers:{'Cache-Control':'no-store'}});
  const priorities:Record<string,string>={urgent:'فوری',normal:'معمولی',low:'کم‌اهمیت'},statuses:Record<string,string>={pending:'در انتظار خرید',ordered:'سفارش داده شد',purchased:'خریداری شد',cancelled:'لغو شد'};
  let total=BigInt(0);const output:Record<string,string|number>[] = result.items.map((item,index)=>{const line=supplierListLineTotal(item.est_cost,item.qty);total+=BigInt(line);return {'ردیف':index+1,'نام کالا':String(item.name),'کد کالا':String(item.sku??''),'تعداد':Number(item.qty),'واحد':String(item.unit??''),'بهای تقریبی':Number(item.est_cost),'جمع تقریبی':line,'اولویت':priorities[String(item.priority)]??String(item.priority),'وضعیت':statuses[String(item.status)]??String(item.status),'یادداشت':String(item.note??'')};});
  output.push({'نام کالا':'جمع تقریبی','جمع تقریبی':total>BigInt(Number.MAX_SAFE_INTEGER)?String(total):Number(total),'یادداشت':'مبالغ به ریال'});
  const workbook=XLSX.utils.book_new();XLSX.utils.book_append_sheet(workbook,XLSX.utils.json_to_sheet(output),'لیست خرید');const buffer=XLSX.write(workbook,{type:'buffer',bookType:'xlsx'}) as Buffer;
  await ctx.database.query(`INSERT INTO ${postgresRelation(ctx.schema,'audit_logs')}(user_id,action,entity,entity_id,"after",branch_id) VALUES($1,'export','supplier_purchase_items',$2,$3,$4)`,[result.actorId,target,JSON.stringify({count:result.items.length}),result.branchId]);
  return new Response(new Uint8Array(buffer),{headers:{'Cache-Control':'no-store','Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="purchase-list-${target}-${new Date().toISOString().slice(0,10)}.xlsx"`}});
 }catch(error){return postgresFailure(error);}
}
