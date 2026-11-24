

import { NextRequest } from "next/server";

import {postgresRepairNotesHttp} from '@/lib/db/pg-repair-notes-http';

/**
 * شرح کار: kinds = private | internal | public
 * - private: فقط نویسنده
 * - internal: پرسنل
 * - public: مشتری هم می‌بیند (فاکتور، پیامک، پورتال)
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairNotesHttp(req,Number((await params).id));

}

/** جستجوی هوشمند در شرح کارهای دستگاه‌های قبلی (تجربیات مشابه) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairNotesHttp(req,Number((await params).id));

}
