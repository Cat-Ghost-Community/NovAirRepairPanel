
import {postgresRepairCatalogHttp} from '@/lib/db/pg-repair-catalog-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** ویرایش/فعال‌سازی/حذف یک تعرفهٔ تعمیرات */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairCatalogHttp(req,'tariffs',Number((await params).id));

}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairCatalogHttp(req,'tariffs',Number((await params).id));

}
