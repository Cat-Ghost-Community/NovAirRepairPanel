
import {postgresRepairWorkflowHttp} from '@/lib/db/pg-repair-workflow-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** کارتابل ارجاع مدیر شعبه: دو گروه + تعمیرکاران با بار کاری */
export async function GET(req: NextRequest) {
 return postgresRepairWorkflowHttp(req,'assignment');

}
