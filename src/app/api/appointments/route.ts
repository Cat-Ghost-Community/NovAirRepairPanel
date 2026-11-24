
import {postgresAppointmentsHttp} from '@/lib/db/pg-appointments-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return postgresAppointmentsHttp(req);

}

export async function POST(req: NextRequest) {
  return postgresAppointmentsHttp(req);

}
