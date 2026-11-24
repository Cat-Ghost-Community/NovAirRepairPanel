

import {postgresRepairsHttp} from '@/lib/db/pg-repair-http';
import { NextRequest } from "next/server";

export async function GET(req: NextRequest) {
  return postgresRepairsHttp(req);

}

export async function POST(req:NextRequest){
 return postgresRepairsHttp(req);

}
