
import {postgresAppointmentsHttp} from '@/lib/db/pg-appointments-http';
import { NextRequest } from "next/server";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresAppointmentsHttp(req,Number((await params).id),true);

}
