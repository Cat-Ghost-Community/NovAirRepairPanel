import {postgresInventoryCommandHttp} from '@/lib/db/pg-inventory-command-http';

import {postgresInventoryReadHttp} from '@/lib/db/pg-inventory-read-http';
import { NextRequest } from "next/server";

/** لیست/جستجوی کالا — برای فرم سفارش خرید و انتخاب سریع */
export async function GET(req: NextRequest) {
  return postgresInventoryReadHttp(req,'choices');

}

export async function POST(req: NextRequest) {
  return postgresInventoryCommandHttp(req);

}
