
import {postgresRepairGroupHttp} from '@/lib/db/pg-repair-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * پذیرش گروهی: چند دستگاه از یک مشتری همزمان پذیرش می‌شوند
 * و همه با یک group_receipt_id مشترک ثبت می‌شوند تا قبض پذیرش واحد چاپ شود.
 */
export async function POST(req: NextRequest) {
  return postgresRepairGroupHttp(req);

}
