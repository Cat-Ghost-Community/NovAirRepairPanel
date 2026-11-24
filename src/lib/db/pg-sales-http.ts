import type {NextRequest} from 'next/server';
import {HttpError} from '../http-error';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {createPostgresSale,listPostgresSales,readPostgresPosCatalog} from './pg-sales';

export async function postgresSalesHttp(req:NextRequest){try{
 const write=req.method==='POST',ctx=await postgresFinancialRequest(req,write?'sales.create':'sales.view'),query=req.nextUrl.searchParams;
 const result=write?await createPostgresSale(ctx.database,ctx.schema,ctx.token,ctx.branchId,await readRequestJson(req),req.headers.get('idempotency-key')):query.get('view')==='catalog'?await readPostgresPosCatalog(ctx.database,ctx.schema,ctx.token,ctx.branchId,query.get('q')??''):!query.get('view')?await listPostgresSales(ctx.database,ctx.schema,ctx.token,ctx.branchId,Number(query.get('page')??1)):null;
 if(result==null)throw new HttpError(400,'نمای فروش معتبر نیست.');return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
