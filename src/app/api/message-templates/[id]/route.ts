
import {postgresSmsHttp} from '@/lib/db/pg-sms-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresSmsHttp(req,'templates',Number((await params).id));

}
