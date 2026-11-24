import {validateId} from './validate-id';
import {HttpError} from './http-error';
import {databaseContention} from './db/contention';

import { statusFa } from "@/lib/status-fa";

import { rial } from "@/lib/money";

export {HttpError} from './http-error';

const responseBodies = new WeakMap<Response, unknown>();
export function ok(data: unknown, init?: ResponseInit) {
  const response = Response.json(data, init);
  responseBodies.set(response, data);
  return response;
}

const FA_RE = /[\u0600-\u06FF]/;

export function fail(err: unknown) {
  if(databaseContention(err))return Response.json({error:'پایگاه داده مشغول پردازش درخواست دیگری است. کمی بعد دوباره تلاش کنید؛ برای عملیات مالی همان شناسهٔ درخواست را نگه دارید.',code:'DATABASE_BUSY'},{status:503,headers:{'Retry-After':'1','Cache-Control':'no-store'}});
  if (err instanceof HttpError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  // خطای عمدی با پیام فارسی (اعتبارسنجی و…) → 400 با همان پیام تا کاربر ببیند
  if (err instanceof Error && err.message && FA_RE.test(err.message) && !(err instanceof TypeError)) {
    return Response.json({ error: err.message }, { status: 400 });
  }
  // خطاهای دامنه با پیام انگلیسی → ترجمه فارسی برای کاربر
  if (err instanceof Error && err.message) {
    const m = err.message;
    const st = m.match(/A ticket in "(.+?)" cannot move to "(.+?)"\./);
    if (st) {
      return Response.json(
        { error: `انتقال از وضعیت «${statusFa(st[1])}» به «${statusFa(st[2])}» مجاز نیست — ابتدا وضعیت‌های میانی مجاز را طی کنید.` },
        { status: 400 }
      );
    }
    const un = m.match(/Unknown status "(.+?)"\./);
    if (un) return Response.json({ error: `وضعیت «${un[1]}» تعریف نشده است.` }, { status: 400 });
    if (m === "Repair ticket not found.") return Response.json({ error: "پذیرش یافت نشد." }, { status: 404 });
    const inv = m.match(/Not enough stock( at this location)?\./);
    if (inv) {
      return Response.json(
        { error: "موجودی کافی نیست — ابتدا از بخش خرید، کالا را به انبار اضافه کنید." },
        { status: 400 }
      );
    }
    if (m === "No inventory location configured.")
      return Response.json({ error: "هیچ انبار پیش‌فرضی تعریف نشده است — از تنظیمات انبار اضافه کنید." }, { status: 400 });
  }
  console.error(JSON.stringify({ event: "api_error", type: err instanceof Error ? err.name : "UnknownError" }));
  return Response.json(
    { error: "خطایی رخ داد. اطلاعات شما امن است — لطفاً دوباره تلاش کنید." },
    { status: 500 }
  );
}

/** اعتبارسنجی سرور — موبایل ایرانی، مبلغ نامنفی، متن با طول مناسب */
export const validate = {
  id:validateId,
  mobile(v: unknown): string | null {
    // تبدیل ارقام فارسی/عربی به انگلیسی، حذف غیرعددی، نرمال‌سازی به ۰۹xxxxxxxxx
    const faDigits = "۰۱۲۳۴۵۶۷۸۹";
    const arDigits = "٠١٢٣٤٥٦٧٨٩";
    const s = String(v ?? "").replace(/[۰-۹٠-٩]/g, (d) => {
      const i = faDigits.indexOf(d);
      return String(i >= 0 ? i : arDigits.indexOf(d));
    }).replace(/\D/g, "");
    if (!s) return null;
    const norm = s.startsWith("98") ? "0" + s.slice(2) : s.startsWith("9") && s.length === 10 ? "0" + s : s;
    if (!/^09\d{9}$/.test(norm)) throw new HttpError(400, "شماره موبایل معتبر نیست (نمونه: ۰۹۱۲۳۴۵۶۷۸۹).");
    return norm;
  },
  amount(v: unknown, label = "مبلغ"): number {
    try { return rial(v, label); }
    catch (error) { throw new HttpError(400, (error as Error).message); }
  },
  required(v: unknown, label: string): string {
    const s = String(v ?? "").trim();
    if (!s) throw new HttpError(400, `${label} الزامی است.`);
    return s;
  },
  maxLength(v: unknown, max: number, label: string): string {
    const s = String(v ?? "");
    if (s.length > max) throw new HttpError(400, `${label} نمی‌تواند بیشتر از ${max} نویسه باشد.`);
    return s;
  },
};
