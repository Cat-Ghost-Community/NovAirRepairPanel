import { NextRequest } from "next/server";

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresPurchaseAction} from '@/lib/db/pg-purchasing';
import {postgresFailure} from '@/lib/db/pg-http';
import {readRequestJson} from '@/lib/request-json';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  {
    try{const {database,schema,token,branchId}=await postgresFinancialRequest(req,'purchasing.manage');const {id}=await params;return Response.json(await postgresPurchaseAction(database,schema,token,branchId,Number(id),req.headers.get('idempotency-key'),await readRequestJson(req)));}catch(error){return postgresFailure(error);}
  }

}
