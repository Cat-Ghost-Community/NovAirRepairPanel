
import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {mergePostgresCustomer} from '@/lib/db/pg-customer-merge';
import {postgresFailure} from '@/lib/db/pg-http';
import {readRequestJson} from '@/lib/request-json';
import {pgId} from '@/lib/db/pg-customer-finance';
import {NextRequest} from "next/server";

export const dynamic="force-dynamic";

/** Legacy UI delegates to the same transactional ownership/financial-history safeguards. */
export async function POST(req:NextRequest){
  {
   try{
    const {database,schema,token,branchId}=await postgresFinancialRequest(req,'customers.edit'),body=await readRequestJson(req);
    return Response.json(await mergePostgresCustomer(database,schema,token,branchId,pgId(body.duplicate_id),pgId(body.master_id),req.headers.get('idempotency-key')),{headers:{'Cache-Control':'no-store'}});
   }catch(error){return postgresFailure(error);}
  }

}
