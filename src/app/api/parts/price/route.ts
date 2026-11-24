
import {postgresInventoryReadHttp} from '@/lib/db/pg-inventory-read-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** «دریافت قیمت از انبار» — قیمت مرجع کالا از دیتابیس معتبر */
export async function GET(req: NextRequest) {
  return postgresInventoryReadHttp(req,'price');

}
