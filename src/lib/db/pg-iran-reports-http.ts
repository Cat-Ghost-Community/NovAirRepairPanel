import type {NextRequest} from 'next/server';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {postgresIranReport} from './pg-iran-reports';

export async function postgresIranReportsHttp(req:NextRequest){try{
 const {database,schema,token,branchId}=await postgresFinancialRequest(req,'finance.view'),query=req.nextUrl.searchParams;
 return Response.json(await postgresIranReport(database,schema,token,branchId,query.get('type')??'pl',Number(query.get('days')??30),Number(query.get('after')??0)),{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
