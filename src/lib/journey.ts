/**
 * «مسیر تعمیر» — خط زمانی کامل و فقط-خواندنی عمر یک پذیرش.
 *
 * این ماژول چیزی را ذخیره نمی‌کند؛ رویدادها را از جداول معتبر موجود تجمیع می‌کند
 * (پذیرش، ارجاع‌ها، وضعیت‌ها، انتقال‌ها، زمان‌سنج، شرح‌کار، قطعات/اجرت، پیوست‌ها،
 * برآورد، فاکتور و پرداخت، پیام‌های مشتری، گارانتی، تحویل/پست و audit_logs).
 * بنابراین هرگز «رویداد موفق الکی» نمی‌سازد و با حذف/تغییر دادهٔ اصلی، سابقه جعل نمی‌شود.
 */

export type JourneyEvent = {
  key: string;
  kind:
    | "accept"
    | "assign"
    | "reassign"
    | "status"
    | "transfer"
    | "time"
    | "note"
    | "item"
    | "attachment"
    | "estimate"
    | "invoice"
    | "payment"
    | "message"
    | "warranty"
    | "delivery"
    | "audit";
  at: string;
  title: string;
  detail?: string | null;
  actor_name?: string | null;
  actor_color?: string | null;
  meta?: Record<string, any> | null;
};

export type JourneySummary = {
  accepted_at: string | null;
  assigned_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  delivered_at: string | null;
  status_name: string | null;
  status_color: string | null;
  technician_name: string | null;
  phase: string;
};
