import {createWarranty,changeWarranty} from '@/lib/warranty';
import { NextRequest } from "next/server";
import { getDb } from "@/lib/db/schema";
import { requireSession, requirePerm, ok, fail, readJson } from "@/lib/api";
import { activeBranch, BRANCH_COOKIE } from "@/lib/branch";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = requireSession(req);
    requirePerm(session, "warranty.view");
    const db = getDb();
    const status = req.nextUrl.searchParams.get("status") ?? "";
    const branch = activeBranch(session, req.cookies.get(BRANCH_COOKIE)?.value).branchId;
    const rows = db.prepare(`SELECT w.* FROM warranties w LEFT JOIN repair_tickets t ON t.id=w.ticket_id
      LEFT JOIN invoices i ON i.id=w.invoice_id LEFT JOIN sales s ON s.id=w.sale_id LEFT JOIN customers c ON c.id=w.customer_id
      WHERE (? IS NULL OR COALESCE(w.branch_id,t.branch_id,i.branch_id,s.branch_id,c.branch_id,(SELECT MIN(a.branch_id) FROM customer_branch_access a WHERE a.customer_id=w.customer_id HAVING COUNT(*)=1))=?)
      AND (w.deleted_at IS NOT NULL)=? AND (?='' OR w.status=?) ORDER BY w.created_at DESC LIMIT 200`).all(branch, branch, req.nextUrl.searchParams.get('archived')==='1'?1:0, status, status);
    return ok({ warranties: rows });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req:NextRequest){try{const session=requireSession(req),body=await readJson<Record<string,unknown>>(req);return ok(createWarranty(getDb(),session,req.cookies.get(BRANCH_COOKIE)?.value,body,req.headers.get('idempotency-key')));}catch(error){return fail(error);}}
export async function PATCH(req:NextRequest){try{const session=requireSession(req),body=await readJson<Record<string,unknown>>(req);return ok(changeWarranty(getDb(),session,req.cookies.get(BRANCH_COOKIE)?.value,body,req.headers.get('idempotency-key')));}catch(error){return fail(error);}}
export async function DELETE(req:NextRequest){try{const session=requireSession(req),body=await readJson<Record<string,unknown>>(req);return ok(changeWarranty(getDb(),session,req.cookies.get(BRANCH_COOKIE)?.value,body,req.headers.get('idempotency-key'),true));}catch(error){return fail(error);}}
