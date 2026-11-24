import {postgresCookieBranch} from '@/lib/db/pg-branch';
import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {postgresOperationalFinance,postgresFinanceBreakdowns} from '@/lib/db/pg-operational-finance';
import { requirePageAccess } from "@/lib/page-access";
import Link from "next/link";

import { fmtMoney, toFaDigits } from "@/lib/format";
import { FinanceCharts } from "./finance-charts";
import { cookies } from "next/headers";
import { BRANCH_COOKIE } from "@/lib/branch";

export const dynamic = "force-dynamic";

export default async function FinancePage() {
  const session=await requirePageAccess('/finance'),cookieStore=await cookies();
  const {report,byTech,byService}=await loadFinance(session,cookieStore);
  const {cashIn:revenue,cashOut,expenses,netFlow:netProfit,receivables,payables,inventoryValue,flow,aging}=report;
  const grossProfit=revenue-cashOut;

  const cards = [
    { label: "دریافت وصول‌شده (ماه)", value: fmtMoney(revenue), tone: "" },
    { label: "پرداخت و استرداد وجه", value: fmtMoney(cashOut), tone: "" },
    { label: "خالص دریافت و پرداخت", value: fmtMoney(grossProfit), tone: revenue > 0 ? (Number(grossProfit) / Number(revenue) >= 0.5 ? "text-emerald-600" : "text-amber-600") : "" },
    { label: "هزینه‌های عملیاتی", value: fmtMoney(expenses), tone: "" },
    { label: "خالص پس از هزینه‌های ثبت‌شده", value: fmtMoney(netProfit), tone: netProfit >= 0 ? "text-emerald-600" : "text-red-600" },
    { label: "مطالبات", value: fmtMoney(receivables), tone: "text-amber-600" },
    { label: "مانده فاکتورهای خرید", value: fmtMoney(payables), tone: "" },
    { label: "ارزش موجودی انبار", value: fmtMoney(inventoryValue), tone: "" },
  ];

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight">خلاصه مالی</h1>
        <p className="text-sm text-zinc-500 mt-0.5">گردش اسناد از ابتدای ماه میلادی جاری (UTC). دریافت شامل پیش‌پرداخت است؛ این گزارش صورت سود و زیان حسابداری نیست.</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Link href="/reports/vat" className="btn-secondary btn-sm">گزارش ارزش افزوده</Link>
          <Link href="/reports" className="btn-secondary btn-sm">گزارش‌های مدیریتی</Link>
            <Link href="/finance/accounting" className="btn-secondary btn-sm">دفتر حسابداری</Link>
          <Link href="/payroll" className="btn-secondary btn-sm">حقوق و دستمزد</Link>
        </div>
      </div>

      <div className="grid grid-cols-1 min-[375px]:grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map((c) => (
          <div key={c.label} className="kpi">
            <div className="kpi-label">{c.label}</div>
            <div className={`kpi-value !text-base sm:!text-xl xl:!text-2xl ${c.tone}`}>
              <bdi dir="ltr" className="block text-right whitespace-nowrap">{c.value.split(" ")[0]}</bdi>
              <span className="block text-sm">{c.value.split(" ").slice(1).join(" ")}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="card card-pad">
        <h2 className="section-title mb-4">جریان نقدی — ۳۰ روز اخیر</h2>
        <FinanceCharts flow={flow} />
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <div className="card">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800"><h2 className="section-title">اقلام فاکتور به تفکیک تعمیرکار (ماه)</h2></div>
          {byTech.length === 0 ? (
            <p className="px-5 py-6 text-sm text-zinc-400">این ماه هنوز فاکتوری صادر نشده است.</p>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
              {byTech.map((t) => {
                const profit = t.revenue - t.cost;
                const margin = t.revenue > 0 ? Math.round((Number(profit) / Number(t.revenue)) * 100) : 0;
                return (
                  <div key={t.name} className="flex items-center justify-between px-5 py-3 text-sm">
                    <span className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.avatar_color }} />
                      {t.name}
                    </span>
                    <span className="text-right">
                      <span className="font-medium">{fmtMoney(t.revenue)}</span>
                      <span className={`ml-2 text-xs ${margin >= 50 ? "text-emerald-600" : "text-amber-600"}`}>حاشیه اقلام {toFaDigits(margin)}٪</span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800"><h2 className="section-title">سنی مطالبات فاکتورها</h2></div>
          <div className="px-5 py-3 space-y-2.5">
            {[
              { label: "فاقد تاریخ معتبر", v: aging.undated, tone: "" },
              { label: "جاری (سرنرسیده)", v: aging.current, tone: "" },
              { label: "۱ تا ۳۰ روز", v: aging.d30, tone: "bg-amber-100 dark:bg-amber-500/10" },
              { label: "۳۱ تا ۶۰ روز", v: aging.d60, tone: "bg-orange-100 dark:bg-orange-500/10" },
              { label: "۶۱ تا ۹۰ روز", v: aging.d90, tone: "bg-red-100 dark:bg-red-500/10" },
              { label: "بیش از ۹۰ روز", v: aging.d90p, tone: "bg-red-200 dark:bg-red-500/20" },
            ].map((a) => (
              <div key={a.label} className={`flex justify-between rounded-lg px-3 py-2 text-sm ${a.tone}`}>
                <span>{a.label}</span>
                <span className="font-medium">{fmtMoney(a.v)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {byService.length > 0 && (
        <div className="card">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800"><h2 className="section-title">مبلغ اقلام خدمات (ماه)</h2></div>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
            {byService.map((s) => (
              <div key={s.category} className="flex justify-between px-5 py-3 text-sm">
                <span>{s.category ?? "دسته‌بندی‌نشده"}</span>
                <span className="font-medium">{fmtMoney(s.revenue)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

async function loadFinance(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>){
 const native=(await readyApplicationPostgres());
 const branch=(await postgresCookieBranch(native.database,native.schema,session,cookieStore.get(BRANCH_COOKIE)?.value));
 {const app=native,now=new Date(),from=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)).toISOString().slice(0,10),until=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1)).toISOString().slice(0,10),flowFrom=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()-29)).toISOString().slice(0,10),token=cookieStore.get('repaid_session')?.value;return app.database.transaction(async()=>({report:await postgresOperationalFinance(app.database,app.schema,token,branch,from,until,flowFrom),...await postgresFinanceBreakdowns(app.database,app.schema,token,branch,from,until)}),{isolation:'repeatable read',readOnly:true});}

// profit by technician (repairs this month): revenue from invoices of their tickets minus part cost

// revenue by service category

}
