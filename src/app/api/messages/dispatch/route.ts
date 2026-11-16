import { NextRequest } from "next/server";
import { getDb } from "@/lib/db/schema";
import { requireSession, requirePerm, fail, ok, readJson, audit, HttpError } from "@/lib/api";
import {dispatchSms,refreshSmsReport} from "@/lib/sms-delivery";

import { activeBranch, BRANCH_COOKIE } from "@/lib/branch";
import { assertBranchResource } from "@/lib/branch-access";
import {atomic} from '@/lib/db/transaction';

export const dynamic = "force-dynamic";

/** صف پیام‌ها + ارسال دستی/تلاش مجدد/لغو */
export async function GET(req: NextRequest) {
  try {
    const session = requireSession(req);
    requirePerm(session, "communication.view");
    const db = getDb();
    const branch = activeBranch(session, req.cookies.get(BRANCH_COOKIE)?.value).branchId;
    const status = req.nextUrl.searchParams.get("status");
    let sql = `SELECT m.*, COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'') customer_name, c.mobile, u.name user_name
      FROM messages m
      LEFT JOIN customers c ON c.id = m.customer_id
      LEFT JOIN users u ON u.id = m.user_id
      LEFT JOIN repair_tickets t ON t.id=m.ticket_id
      WHERE m.channel='sms' AND (? IS NULL OR COALESCE(m.branch_id,t.branch_id,c.branch_id,(SELECT MIN(a.branch_id) FROM customer_branch_access a WHERE a.customer_id=m.customer_id HAVING COUNT(*)=1))=?)`;
    const params: any[] = [branch, branch];
    if (status) { sql += " AND m.status = ?"; params.push(status); }
    sql += " ORDER BY m.created_at DESC LIMIT 200";
    const rows = db.prepare(sql).all(...params) as any[];
    const counts = db.prepare(`SELECT m.status, COUNT(*) c FROM messages m LEFT JOIN repair_tickets t ON t.id=m.ticket_id LEFT JOIN customers c ON c.id=m.customer_id
      WHERE m.channel='sms' AND (? IS NULL OR COALESCE(m.branch_id,t.branch_id,c.branch_id,(SELECT MIN(a.branch_id) FROM customer_branch_access a WHERE a.customer_id=m.customer_id HAVING COUNT(*)=1))=?) GROUP BY m.status`).all(branch, branch) as any[];
    const provider = (db.prepare("SELECT value FROM settings WHERE key = 'sms_provider'").get() as any)?.value ?? "none";
    return ok({ messages: rows, counts, provider });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = requireSession(req);
    requirePerm(session, "communication.send");
    const b = await readJson(req);
    const db = getDb();
    const branch = activeBranch(session, req.cookies.get(BRANCH_COOKIE)?.value).branchId;
    if (b.action !== "retry_all_failed") {
      assertBranchResource(db, session, req.cookies.get(BRANCH_COOKIE)?.value, "message", b.id);
      const source = db.prepare("SELECT channel FROM messages WHERE id=?").get(Number(b.id)) as { channel: string };
      if (source.channel !== "sms") throw new HttpError(410, "این مسیر ارتباطی در دسترس نیست.");
    }
    if(b.action==='confirm_not_sent'){
      requirePerm(session,'communication.manage');
      if(!['owner','admin'].includes(session.user.role)||b.confirmed!==true||typeof b.reason!=='string'||b.reason.trim().length<10||b.reason.length>2000)throw new HttpError(403,'تأیید مدیر ارشد و شرح مستند بررسی درگاه (حداقل ۱۰ نویسه) لازم است.');
      return atomic(db,()=>{
        if(!db.prepare("UPDATE messages SET status='queued',last_error=NULL WHERE id=? AND status='unknown' AND provider_message_id IS NULL RETURNING id").get(Number(b.id)))throw new HttpError(409,'فقط پیام نامشخص بدون شناسهٔ درگاه قابل بررسی برای ارسال مجدد است.');
        audit(session,'reconcile_not_sent','message',Number(b.id),{status:'unknown'},{status:'queued',reason:b.reason.trim()});return ok({done:true});
      });
    }
    if(b.action=== "report"){return ok({done:await refreshSmsReport(db,Number(b.id))});}
    if (b.action === "retry" || b.action === "send_now") {
      const result=await dispatchSms(db,Number(b.id));
      return ok({done:true,sent:result.ok,error:result.error});
    }
    if (b.action === "cancel") {
      const changed = db.prepare("UPDATE messages SET status = 'cancelled' WHERE id = ? AND status = 'queued' RETURNING id").get(Number(b.id));
      if (!changed) throw new HttpError(409, "این پیام دیگر در صف نیست. وضعیت را تازه‌سازی کنید.");
      audit(session, "cancel", "message", Number(b.id));
      return ok({ done: true });
    }
    if (b.action === "retry_all_failed") {
      const failed = db.prepare(`SELECT m.* FROM messages m LEFT JOIN repair_tickets t ON t.id=m.ticket_id LEFT JOIN customers c ON c.id=m.customer_id
        WHERE m.status='failed' AND m.direction='out' AND m.channel='sms'
        AND (? IS NULL OR COALESCE(m.branch_id,t.branch_id,c.branch_id,(SELECT MIN(a.branch_id) FROM customer_branch_access a WHERE a.customer_id=m.customer_id HAVING COUNT(*)=1))=?) LIMIT 50`).all(branch, branch) as any[];
      let sent = 0;
      for (const f of failed) {
        const r=await dispatchSms(db,Number(f.id));
        if (r.ok) sent++;
      }
      return ok({ done: true, retried: failed.length, sent });
    }
    return fail(new Error("عملیات نامعتبر"));
  } catch (e) {
    return fail(e);
  }
}
