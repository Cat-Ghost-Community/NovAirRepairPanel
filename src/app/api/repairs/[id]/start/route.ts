
import {postgresRepairWorkHttp} from '@/lib/db/pg-repair-work-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** شروع صریح تعمیر از کارتابل تعمیرکار — انتقال به «In Repair» + شروع زمان‌سنج */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairWorkHttp(req,Number((await params).id),'start');

}
