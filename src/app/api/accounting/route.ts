import { NextRequest } from "next/server";

import {postgresAccountingHttp} from '@/lib/db/pg-accounting-http';

export const dynamic="force-dynamic";

export async function GET(req:NextRequest) {
  return postgresAccountingHttp(req);

}

export async function POST(req:NextRequest) {
  return postgresAccountingHttp(req);

}
