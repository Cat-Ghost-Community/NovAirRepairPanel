

import {postgresTrackingHttp} from '@/lib/db/pg-tracking-http';
import { NextRequest } from "next/server";

export async function POST(req: NextRequest) {
  return postgresTrackingHttp(req,'verify');

}
