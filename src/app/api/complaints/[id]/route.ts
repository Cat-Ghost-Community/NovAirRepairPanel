
import {postgresComplaintsHttp} from '@/lib/db/pg-complaints-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresComplaintsHttp(req,Number((await params).id));

}
