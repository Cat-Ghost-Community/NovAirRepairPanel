import { NextRequest } from "next/server";

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresChecks,postgresMutateCheck} from '@/lib/db/pg-checks';
import {postgresFailure} from '@/lib/db/pg-http';
import {readRequestJson} from '@/lib/request-json';

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  {
    try{const {database,schema,token,branchId}=await postgresFinancialRequest(req,'finance.view');return Response.json(await postgresChecks(database,schema,token,branchId,{status:req.nextUrl.searchParams.get('status')??undefined,kind:req.nextUrl.searchParams.get('kind')??undefined,page:Number(req.nextUrl.searchParams.get('page')??1),size:Number(req.nextUrl.searchParams.get('size')??100)}),{headers:{'Cache-Control':'no-store'}});}catch(error){return postgresFailure(error);}
  }

}

export async function POST(req: NextRequest) {
  {
    try{const {database,schema,token,branchId}=await postgresFinancialRequest(req,'finance.manage');return Response.json(await postgresMutateCheck(database,schema,token,branchId,req.headers.get('idempotency-key'),await readRequestJson(req)));}catch(error){return postgresFailure(error);}
  }

}
