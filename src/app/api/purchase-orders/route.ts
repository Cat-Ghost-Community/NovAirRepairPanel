import { NextRequest } from "next/server";

import { HttpError } from "@/lib/api";

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresCreatePurchaseOrder,postgresPurchaseOrders} from '@/lib/db/pg-purchasing';
import {postgresFailure} from '@/lib/db/pg-http';
import {readRequestJson} from '@/lib/request-json';

export async function GET(req: NextRequest) {
  {
    try{const {database,schema,token,branchId}=await postgresFinancialRequest(req,'purchasing.view');return Response.json(await postgresPurchaseOrders(database,schema,token,branchId,Number(req.nextUrl.searchParams.get('page')??1),Number(req.nextUrl.searchParams.get('size')??50)),{headers:{'Cache-Control':'no-store'}});}catch(error){return postgresFailure(error);}
  }

}

export async function POST(req: NextRequest) {
  {
    try{const {database,schema,token,branchId,scope}=await postgresFinancialRequest(req,'purchasing.manage');const branch=branchId??scope.session.user.branch_id;if(branch==null)throw new HttpError(409,'شعبهٔ خرید مشخص نیست.');return Response.json(await postgresCreatePurchaseOrder(database,schema,token,branch,req.headers.get('idempotency-key'),await readRequestJson(req)));}catch(error){return postgresFailure(error);}
  }

}
