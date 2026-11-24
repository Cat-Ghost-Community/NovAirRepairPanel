

import {postgresEstimatesHttp} from '@/lib/db/pg-estimates-http';

import { NextRequest } from "next/server";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresEstimatesHttp(req,(await params).id);

}
