import {atomicRepairMutation} from '@/lib/api';
import { requireRepairAccess } from "@/lib/repair-access";
import { NextRequest } from "next/server";
import { getDb, nextSeq } from "@/lib/db/schema";
import { requireSession, fail, ok, readJson, audit, requirePerm,HttpError } from "@/lib/api";
import { addCustomerEvent } from "@/lib/repair";
import {taxRatePct} from '@/lib/finance';
import {managedCase} from '@/lib/managed-repair';
import {enqueueStatusSms} from '@/lib/sms-events';
import {sumRial,multiplyRial,percentRial,rial} from '@/lib/money';
import { fmtMoney } from "@/lib/format";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = requireSession(req);
    requirePerm(session, "estimates.create");
    const { id } = await params;
    requireRepairAccess(session, Number(id), req.cookies.get("repaid_branch")?.value);
    const ticketId = Number(id);
    const b = req.body==null?{}:await readJson(req);
    const db = getDb();
    return atomicRepairMutation(db,req,session,Number(id),()=>{
    const ticket = db.prepare("SELECT * FROM repair_tickets WHERE id = ?").get(ticketId) as any;
    if (!ticket) return Response.json({ error: "پذیرش یافت نشد." }, { status: 404 });
    const managed=managedCase(db,ticketId);
    if(managed&&db.prepare("SELECT id FROM invoices WHERE ticket_id=? AND status!='cancelled' LIMIT 1").get(ticketId))throw new HttpError(409,'ابتدا فاکتور فعال را از مسیر اصلاح مجاز تعیین تکلیف کنید.');
    if(db.prepare("SELECT id FROM repair_statuses WHERE id=? AND name='Cancelled'").get(ticket.status_id))throw new HttpError(409,'برآورد تازه برای پذیرش لغوشده به بازبینی کنترل‌شده نیاز دارد.');

    // اقلام تعرفه که کاربر هنگام ساخت برآورد انتخاب کرده: ابتدا به اقلام پذیرش اضافه می‌شوند
    const extraTariffs: number[] = Array.isArray(b?.extra_tariffs)
      ? b.extra_tariffs.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    if (extraTariffs.length > 0) {
      const pickTariff = db.prepare("SELECT id, title, brand, labor_price, warranty_days FROM repair_tariffs WHERE id = ? AND is_active = 1");
      const addItem = db.prepare(
        "INSERT INTO ticket_items(ticket_id, kind, ref_id, name, qty, unit_price, cost, warranty_days, added_by) VALUES(?,?,?,?,?,?,?,?,?)"
      );
      for (const tariffId of extraTariffs) {
        const t = pickTariff.get(tariffId) as any;
        if (!t) continue;
        addItem.run(
          ticketId,
          "labor",
          t.id,
          `${t.title}${t.brand ? ` (${t.brand})` : ""}`,
          1,
          t.labor_price,
          0,
          Math.max(0, Math.round(Number(t.warranty_days ?? 0) || 0)),
          session.user.id
        );
        audit(session, "add", "ticket_item", ticketId, null, { from_tariff: t.id, name: t.title, price: t.labor_price });
      }
    }

    const items = db.prepare("SELECT * FROM ticket_items WHERE ticket_id = ? ORDER BY id").all(ticketId) as any[];
    if (items.length === 0) return Response.json({ error: "قبل از ایجاد برآورد، قطعه یا خدمت اضافه کنید." }, { status: 400 });

    const subtotal = sumRial([...items.map((i:any)=>multiplyRial(i.unit_price,i.qty)),rial(ticket.diagnostic_fee??0)]);
    const tax = percentRial(subtotal,taxRatePct()),total = sumRial([subtotal,tax]);
    const deposit=rial(b.deposit??0);if(deposit>total)throw new HttpError(400,'پیش‌دریافت درخواستی از مبلغ برآورد بیشتر است.');
    const number = nextSeq("estimate", "EST-");
    const token = crypto.randomUUID().replace(/-/g, "");

    const estId = db.prepare(
      `INSERT INTO estimates(number, ticket_id, customer_id, device_id, status, subtotal, tax, total, deposit, valid_until, notes, terms, public_token, created_by)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      number, ticketId, ticket.customer_id, ticket.device_id, managed?'draft':'sent', subtotal, tax, total, deposit,
      new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      null, "اعتبار این برآورد ۷ روز است.", token, session.user.id
    ).lastInsertRowid as number;

    const insItem = db.prepare("INSERT INTO estimate_items(estimate_id, kind, ref_id, name, qty, unit_price, total) VALUES(?,?,?,?,?,?,?)");
    for (const i of items) insItem.run(estId, i.kind, i.ref_id, i.name, i.qty, i.unit_price, multiplyRial(i.unit_price,i.qty));
    if (ticket.diagnostic_fee > 0) insItem.run(estId, "fee", null, "هزینه عیب‌یابی", 1, ticket.diagnostic_fee, ticket.diagnostic_fee);

    db.prepare("UPDATE repair_tickets SET estimate_id = ? WHERE id = ?").run(estId, ticketId);
    audit(session, "create", "estimate", estId, null, { number, total });
    addCustomerEvent(ticket.customer_id, "estimate", `برآورد ${number} ${managed?'برای بررسی داخلی آماده شد':'ارسال شد'}`, `جمع ${fmtMoney(total)}`, session.user.id, ticketId);

    // queue customer message
    if(!managed)enqueueStatusSms(db,ticketId,{name:'Waiting for Customer Approval',notify_customer:1},session.user.id,'estimate_ready','estimate:'+String(estId));

    return ok({ id: estId, number });
    });
  } catch (e) {
    return fail(e);
  }
}
