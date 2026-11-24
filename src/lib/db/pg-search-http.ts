import type {NextRequest} from 'next/server';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {searchPostgresApplication} from './pg-search';

export async function postgresSearchHttp(req:NextRequest){
 try{
  const {database,schema,token,branchId}=await postgresFinancialRequest(req,undefined);
  return Response.json(await searchPostgresApplication(database,schema,token,branchId,req.nextUrl.searchParams.get('q')??''),{headers:{'Cache-Control':'no-store'}});
 }catch(error){return postgresFailure(error);}
}
