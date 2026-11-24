
import {postgresAppointmentsHttp} from '@/lib/db/pg-appointments-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const ALLOWED = ["requested", "confirmed", "completed", "cancelled"];

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresAppointmentsHttp(req,Number((await params).id));

}
