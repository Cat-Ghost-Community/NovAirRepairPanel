import type {NextRequest} from 'next/server';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {pgId} from './pg-customer-finance';
import {listPostgresPartChoices,pricePostgresPart,searchPostgresPartStock} from './pg-inventory-read';

export async function postgresInventoryReadHttp(req:NextRequest,view:'choices'|'price'|'search'){
 try{
  const {database,schema,token,branchId}=await postgresFinancialRequest(req,'inventory.view'),query=req.nextUrl.searchParams;
  const requested=Number(query.get('limit')??100),limit=Number.isSafeInteger(requested)?Math.min(200,Math.max(1,requested)):100;
  const result=view==='choices'?await listPostgresPartChoices(database,schema,token,branchId,query.get('q')??'',limit):view==='price'?await pricePostgresPart(database,schema,token,branchId,pgId(query.get('id'))):await searchPostgresPartStock(database,schema,token,branchId,query.get('q')??'');
  return Response.json(result,{headers:{'Cache-Control':'no-store'}});
 }catch(error){return postgresFailure(error);}
}
