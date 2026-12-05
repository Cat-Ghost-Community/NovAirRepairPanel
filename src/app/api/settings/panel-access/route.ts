import type {NextRequest} from 'next/server';
import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresFailure} from '@/lib/db/pg-http';
import {PostgresPanelAccess} from '@/lib/db/pg-panel-access';
import {readRequestJson} from '@/lib/request-json';

async function handle(request:NextRequest){
 try{
  const {database,schema,token}=await postgresFinancialRequest(request,'settings.edit');
  const repo=new PostgresPanelAccess(database,schema);
  const params=request.nextUrl.searchParams;
  const data=request.method==='POST'?await repo.save(token,await readRequestJson(request),request.headers.get('idempotency-key')):
   await repo.read(token,params.get('scope'),params.get('subject'),params.get('q'));
  return Response.json(data,{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return postgresFailure(error);}
}

export {handle as GET,handle as POST};
