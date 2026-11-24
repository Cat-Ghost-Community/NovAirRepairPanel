
import {postgresRepairWorkHttp} from '@/lib/db/pg-repair-work-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** ثبت زمان کار روی پذیرش — شروع/توقف/ادامه/پایان + ثبت دستی */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairWorkHttp(req,Number((await params).id),'time');

}

/** خلاصه زمان‌های یک پذیرش */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairWorkHttp(req,Number((await params).id),'time');

}
