import {toFaDigits} from './format';
/**
 * ثابت‌ها و نوع‌های امن‌ برای مرورگر — نباید هیچ وابستگی به دیتابیس داشته باشند،
 * وگرنه `ماژول‌های مخصوص پایگاه داده` به باندل کلاینت کشیده می‌شود و بیلد شکست می‌خورد.
 */

export const MOODS: Array<{ value: number; emoji: string; label: string; ring: string }> = [
  { value: 5, emoji: "🤩", label: "عالی", ring: "ring-emerald-400" },
  { value: 4, emoji: "🙂", label: "خوب", ring: "ring-lime-400" },
  { value: 3, emoji: "😐", label: "معمولی", ring: "ring-amber-400" },
  { value: 2, emoji: "😕", label: "خسته", ring: "ring-orange-400" },
  { value: 1, emoji: "😣", label: "سخت", ring: "ring-red-400" },
];

export const moodByValue = (v: number | null | undefined) =>
  MOODS.find((m) => m.value === Number(v)) ?? MOODS[2];

/** یک روز از داده‌های واقعیِ کارِ کارمند */
export type DayActivity = {
  workedMinutes: number;
  ticketCount: number;
  tickets: Array<{
    number: string;
    minutes: number;
    estimated: boolean;
    customer: string;
    device: string;
    status: string;
    statusColor: string;
  }>;
  statusChanges: Array<{ ticket: string; to: string; toColor: string; note: string }>;
  notes: Array<{ ticket: string; body: string }>;
  deliveries: number;
  estimatesApproved: number;
};
export type DailyReport = {
  id: number;
  user_id?:number;
  report_date: string;
  summary: string;
  achievements: string;
  blockers: string;
  tomorrow: string;
  mood: number;
  worked_minutes: number;
  ticket_count: number;
  tickets_json: string;
  shift_start: string;
  shift_end: string;
  signature_data: string | null;
  status: string;
  submitted_at: string | null;
  updated_at?: string;
  revision?: number;
};

/** خلاصهٔ متنیِ خودکار — قابل ویرایش توسط کارمند */
export function autoSummary(a: DayActivity): string {
  const n = (x: number) => toFaDigits(x);
  const parts: string[] = [];
  if (a.ticketCount) parts.push(`روی ${n(a.ticketCount)} دستگاه کار کردم`);
  const h = Math.floor(a.workedMinutes / 60);
  const m = a.workedMinutes % 60;
  if (h || m) {
    const timeStr = [h ? `${n(h)} ساعت` : "", m ? `${n(m)} دقیقه` : ""].filter(Boolean).join(" و ");
    parts.push(`مجموع ${timeStr} زمان کار ثبت شد`);
  }
  if (a.deliveries) parts.push(`${n(a.deliveries)} دستگاه به مرحله تحویل رسید`);
  if (a.estimatesApproved) parts.push(`${n(a.estimatesApproved)} برآورد تأیید شد`);
  return parts.length ? `${parts.join("؛ ")}.` : "";
}
