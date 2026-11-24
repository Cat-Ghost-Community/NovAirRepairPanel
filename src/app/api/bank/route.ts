import { NextRequest } from "next/server";

import { type BankInput } from "@/lib/bank";

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresMutateBank,postgresBankPosition} from '@/lib/db/postgres-bank';
import {postgresFailure} from '@/lib/db/pg-http';
import {readRequestJson} from '@/lib/request-json';

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  {
    try{
      const {database,schema,token}=await postgresFinancialRequest(req,'finance.view');
      const result=await postgresBankPosition(database,schema,token,{page:Number(req.nextUrl.searchParams.get('page')??1),size:Number(req.nextUrl.searchParams.get('size')??50)});
      return Response.json({...result,accounts:result.accounts.map(account=>({...account,current_balance:account.registered_balance,is_active:account.active?1:0})),txns:result.transactions},{headers:{'Cache-Control':'no-store'}});
    }catch(error){return postgresFailure(error);}
  }

}

export async function POST(req: NextRequest) {
  {
    try{
      const {database,schema,token}=await postgresFinancialRequest(req,'finance.manage');
      const body=await readRequestJson(req) as unknown as BankInput;
      return Response.json(await postgresMutateBank(database,schema,token,req.headers.get('idempotency-key'),body));
    }catch(error){return postgresFailure(error);}
  }

}
