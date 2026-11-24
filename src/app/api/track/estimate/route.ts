import { NextRequest } from "next/server";

import {postgresEstimatesHttp} from '@/lib/db/pg-estimates-http';

export async function POST(req: NextRequest) {
  return postgresEstimatesHttp(req);

}
