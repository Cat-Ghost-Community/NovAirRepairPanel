
import {postgresRepairWorkflowHttp} from '@/lib/db/pg-repair-workflow-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * ارجاع / ارجاع مجدد (تک‌دستگاهی و گروهی).
 * هر دستگاه با «expect» (تعمیرکار فعلی) مقایسه و به‌صورت اتمیک به‌روزرسانی می‌شود؛
 * نتیجهٔ هر دستگاه جداگانه برگردانده می‌شود تا موفقیت جزئی پنهان نماند.
 */
export async function POST(req: NextRequest) {
 return postgresRepairWorkflowHttp(req,'assign');

}
