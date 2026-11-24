
import {postgresRepairPrivateHttp} from '@/lib/db/pg-repair-private-http';
import { NextRequest } from "next/server";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 return postgresRepairPrivateHttp(req,(await params).id,'attachment');

}
