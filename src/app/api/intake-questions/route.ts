
import {postgresRepairCatalogHttp} from '@/lib/db/pg-repair-catalog-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** سوالات سفارشی پذیرش — مدیریت و لیست */
export async function GET(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'questions');

}

export async function POST(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'questions');

}

export async function PATCH(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'questions');

}

export async function DELETE(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'questions');

}
