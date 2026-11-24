import { NextRequest } from "next/server";

import {postgresCustomersHttp} from '@/lib/db/pg-http';
import {postgresOperationalHttp} from '@/lib/db/pg-operational-http';

export async function GET(req:NextRequest,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;return req.nextUrl.searchParams.get('view')==='merge_history'?postgresOperationalHttp(req,'customer-profile',Number(id)):postgresCustomersHttp(req,Number(id));

}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresOperationalHttp(req,'customer-profile',Number((await params).id));

}
