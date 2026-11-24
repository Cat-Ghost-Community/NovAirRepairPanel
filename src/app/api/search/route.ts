
import {postgresSearchHttp} from '@/lib/db/pg-search-http';

import { NextRequest } from "next/server";

export async function GET(req: NextRequest) {
  return postgresSearchHttp(req);

}
