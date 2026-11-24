import { NextRequest } from "next/server";

import {postgresOperationalHttp} from '@/lib/db/pg-operational-http';

export async function GET(req: NextRequest) {
  return postgresOperationalHttp(req,'devices');

}

export async function POST(req: NextRequest) {
  return postgresOperationalHttp(req,'devices');

}
