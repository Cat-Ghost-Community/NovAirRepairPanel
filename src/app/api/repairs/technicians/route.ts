
import {postgresRepairWorkflowHttp} from '@/lib/db/pg-repair-workflow-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** تعمیرکاران قابل ارجاع با بار کاری واقعی — برای مودال ارجاع */
export async function GET(req: NextRequest) {
 return postgresRepairWorkflowHttp(req,'technicians');

}
