import type {NextRequest} from 'next/server';

import {postgresManagedRepairHttp} from '@/lib/db/pg-managed-repair-http';

export async function GET(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 return postgresManagedRepairHttp(req,(await params).id);

}
export async function POST(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 return postgresManagedRepairHttp(req,(await params).id);

}
