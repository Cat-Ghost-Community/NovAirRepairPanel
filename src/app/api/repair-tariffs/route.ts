
import {postgresRepairCatalogHttp} from '@/lib/db/pg-repair-catalog-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** فهرست تعرفهٔ تعمیرات — مدیر اجرت و گارانتی هر نوع دستگاه/ایراد را اینجا تعیین می‌کند */
export async function GET(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'tariffs');

}

export async function POST(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'tariffs');

}
