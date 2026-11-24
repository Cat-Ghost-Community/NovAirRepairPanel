
import {postgresRepairJourneyHttp} from '@/lib/db/pg-repair-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** «مسیر تعمیر» — خط زمانی کامل و فقط-خواندنی یک پذیرش */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairJourneyHttp(req,(await params).id);

}
