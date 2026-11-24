import {NextRequest} from 'next/server';

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresDatabaseHealth} from '@/lib/db/pg-database-health';
import {postgresFailure} from '@/lib/db/pg-http';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 {try{const {database,schema,token,branchId}=await postgresFinancialRequest(req,'settings.edit');return Response.json(await postgresDatabaseHealth(database,schema,token,branchId),{headers:{'Cache-Control':'no-store'}});}catch(error){return postgresFailure(error);}}
 }
