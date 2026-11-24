
import {postgresRepairWorkHttp} from '@/lib/db/pg-repair-work-http';

import { NextRequest } from "next/server";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairWorkHttp(req,Number((await params).id),'checklist');

}
