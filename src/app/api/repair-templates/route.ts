
import {postgresRepairCatalogHttp} from '@/lib/db/pg-repair-catalog-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** الگوهای پذیرش — برای پذیرش سریع دستگاه‌های تکراری */
export async function GET(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'templates');

}

export async function POST(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'templates');

}

export async function PATCH(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'templates');

}

export async function DELETE(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'templates');

}
