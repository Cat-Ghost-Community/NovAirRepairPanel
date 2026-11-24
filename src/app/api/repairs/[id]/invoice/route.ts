
import {postgresRepairBillingHttp} from '@/lib/db/pg-repair-billing-http';

import { NextRequest } from "next/server";

/** Legacy workspace action delegates to the same invoice authority. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairBillingHttp(req,(await params).id,false);

}
