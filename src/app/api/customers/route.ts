

import { NextRequest } from "next/server";

import {postgresCustomersHttp} from '@/lib/db/pg-http';

export async function GET(req: NextRequest) {
  return postgresCustomersHttp(req);

}

export async function POST(req: NextRequest) {
  return postgresCustomersHttp(req);

}
