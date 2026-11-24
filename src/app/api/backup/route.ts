import { NextRequest } from "next/server";

import {postgresRecoveryJobsHttp} from '@/lib/db/pg-recovery-jobs-http';

export const dynamic = "force-dynamic";

/**
 * پشتیبان‌گیری دستی: خروجی فایل دیتابیس برای دانلود.
 * Online snapshot includes committed WAL; streaming avoids a whole-database RAM copy.
 */
export async function GET(req: NextRequest) {
  return postgresRecoveryJobsHttp(req);

}

export async function POST(req:NextRequest){return GET(req);}
