import { NextRequest } from "next/server";

import {postgresSalesHttp} from '@/lib/db/pg-sales-http';

export async function GET(req: NextRequest) {
  return postgresSalesHttp(req);

}

export async function POST(req: NextRequest) {
  return postgresSalesHttp(req);

}
