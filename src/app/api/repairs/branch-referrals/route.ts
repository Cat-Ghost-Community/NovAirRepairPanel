import type { NextRequest } from 'next/server';
import { PostgresBranchReferrals } from '@/lib/db/pg-branch-referrals';
import { postgresFinancialRequest } from '@/lib/db/pg-financial-http';
import { postgresFailure } from '@/lib/db/pg-http';
import { readRequestJson } from '@/lib/request-json';

async function mutate(req: NextRequest) {
  try {
    const {database,schema,token,branchId} = await postgresFinancialRequest(req,'repairs.assign');
    const referrals = new PostgresBranchReferrals(database,schema);
    const body = await readRequestJson(req), key = req.headers.get('idempotency-key');
    const result = await (req.method==='POST' ? referrals.create(token,branchId,body,key) : referrals.decide(token,branchId,body,key));
    return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    return postgresFailure(error);
  }
}

export {mutate as POST,mutate as PATCH};
