import { NextRequest } from "next/server";

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresCreateExpense,postgresExpenses} from '@/lib/db/pg-expenses';
import {postgresFailure} from '@/lib/db/pg-http';
import {readRequestJson} from '@/lib/request-json';

export async function GET(req: NextRequest) {
  {
    try{
      const {database,schema,token,branchId}=await postgresFinancialRequest(req,'expenses.view');
      return Response.json(await postgresExpenses(database,schema,token,branchId,{page:Number(req.nextUrl.searchParams.get('page')??1),size:Number(req.nextUrl.searchParams.get('size')??50)}),{headers:{'Cache-Control':'no-store'}});
    }catch(error){return postgresFailure(error);}
  }

}

export async function POST(req: NextRequest) {
  {
    try{
      const {database,schema,token,branchId,scope}=await postgresFinancialRequest(req,'expenses.manage');
      const branch=branchId??scope.session.user.branch_id;if(branch==null)return Response.json({error:'شعبهٔ هزینه مشخص نیست.'},{status:409});
      return Response.json(await postgresCreateExpense(database,schema,token,branch,req.headers.get('idempotency-key'),await readRequestJson(req)));
    }catch(error){return postgresFailure(error);}
  }

}
