

import {postgresRepairAttachmentHttp} from '@/lib/db/pg-repair-attachment-http';
import { NextRequest } from "next/server";

const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "application/pdf"];
const MAX_SIZE = 10 * 1024 * 1024;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairAttachmentHttp(req,(await params).id);

}
