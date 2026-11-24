
import {postgresSupplierListHttp} from '@/lib/db/pg-supplier-list-http';

import { NextRequest } from "next/server";

const STATUSES = ["pending", "ordered", "purchased", "cancelled"];
const PRIORITIES = ["low", "normal", "urgent"];

/** تغییر وضعیت/تعداد/یادداشت یک قلم از لیست خرید تأمین‌کننده */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ itemId: string }> }) {
 return postgresSupplierListHttp(req,(await params).itemId,'item');

}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ itemId: string }> }) {
 return postgresSupplierListHttp(req,(await params).itemId,'item');

}
