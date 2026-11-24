
import {postgresRepairCatalogHttp} from '@/lib/db/pg-repair-catalog-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** فهرست خدمات — همین خدمات در برآورد و فاکتور استفاده می‌شوند */
export async function GET(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'services');

}

export async function POST(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'services');

}

export async function PATCH(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'services');

}

export async function DELETE(req: NextRequest) {
  return postgresRepairCatalogHttp(req,'services');

}
