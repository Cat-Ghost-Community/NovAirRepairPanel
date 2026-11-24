
import {postgresComplaintsHttp} from '@/lib/db/pg-complaints-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return postgresComplaintsHttp(req);

}

export async function POST(req: NextRequest) {
  return postgresComplaintsHttp(req);

}
