
import {postgresRepairWorkflowHttp} from '@/lib/db/pg-repair-workflow-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** کارتابل تعمیرکار: دستگاه‌های ارجاع‌شده به خودم، گروه‌بندی‌شده بر اساس فاز */
export async function GET(req: NextRequest) {
 return postgresRepairWorkflowHttp(req,'queue');

}
