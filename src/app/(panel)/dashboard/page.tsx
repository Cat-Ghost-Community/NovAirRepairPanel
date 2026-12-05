
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {postgresCookieBranch} from '@/lib/db/pg-branch';
import {postgresDashboard} from '@/lib/db/pg-dashboard';
import {hasPerm} from '@/lib/perms-shared';
import {hasPageAccess} from '@/lib/page-permissions';
import { requirePageAccess } from "@/lib/page-access";
import {TehranGreeting} from '@/components/tehran-greeting';

import { ROLE_LABELS } from "@/lib/auth";
import { BRANCH_COOKIE } from "@/lib/branch";
import { cookies } from "next/headers";
import { Icon } from "@/components/icon";
import { fmtMoney, faNum, toFaDigits, rialToDisplay, getCurrencyUnit } from "@/lib/format";
import Link from "next/link";
import {DeferredDashboardCharts} from '@/components/deferred-dashboard-charts';
import { statusFa } from "@/lib/status-fa";

import { Panel, KpiTile, MiniStat, WIDGET_SPAN, type Tone } from "../dashboard-parts";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const session=await requirePageAccess("/dashboard");
  const cookieStore = await cookies();
  const user = session.user;
  // One request-scoped clock snapshot keeps the greeting, date and age windows consistent.
  const serverNow = new Date().getTime();

  const role = user.role;
  const isOwnerLike = ["owner", "admin"].includes(role);
  const isTech = role === "technician";
  const isReception = role === "reception" || role === "sales";
  const isAccountant = role === "accountant";

  // محدودهٔ شعبه: مدیران «همه شعب» یا شعبهٔ انتخابی، بقیه قفل روی شعبهٔ خودشان
  const app=(await readyApplicationPostgres());
  const branch=(await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value));
  const scope=({branchId:branch,all:branch==null,canSwitch:isOwnerLike});
  const data=(await postgresDashboard(app.database,app.schema,cookieStore.get('repaid_session')?.value,branch,serverNow));
  const {branchName,canFinancial,repairsToday,activeCount,diagnosing,awaitingApproval,waitingParts,readyPickup,delivered30,warrantyRepairs,devicesInShop,newCustomers30,delayed,salesToday,paymentsToday,revenueMonth,expensesMonth,receivables,unpaidInvoices,lowStock,outOfStock,openPOs,upcomingDue,revSeries,repairSeries,assignedToMe,unclaimed,statusDist,statusTotal,recentPayments,totalRepairs,deliveredTotal,totalCustomers,totalDevices,avgRepairDays,successRate}=data;
  const can=(permission:string)=>hasPerm(data.permissions,permission);
  const jalaliToday = new Intl.DateTimeFormat("fa-IR", { timeZone:"Asia/Tehran", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(serverNow));

  type KpiRow = { label: string; value: string | number; href: string; icon: string; tone: Tone; alert?: boolean };
  const kpis: KpiRow[] = isTech
    ? [
        { label: "ارجاع‌شده به من", value: assignedToMe, href: "/repairs?mine=1", icon: "user-check", tone: "brand" },
        { label: "در حال عیب‌یابی", value: diagnosing, href: "/repairs?status=Diagnosing", icon: "search", tone: "purple" },
        { label: "انتظار قطعه", value: waitingParts, href: "/repairs?status=Waiting+for+Parts", icon: "package-search", tone: "amber" },
        { label: "سررسید گذشته", value: delayed, href: "/repairs?delayed=1", icon: "clock", tone: "red", alert: delayed > 0 },
      ]
    : isReception
    ? [
        { label: "پذیرش‌های امروز", value: repairsToday, href: "/repairs", icon: "wrench", tone: "brand" },
        { label: "در انتظار تأیید", value: awaitingApproval, href: "/repairs?status=Waiting+for+Customer+Approval", icon: "clipboard-clock", tone: "amber" },
        { label: "آماده تحویل", value: readyPickup, href: "/repairs?status=Ready+for+Pickup", icon: "package-check", tone: "emerald", alert: readyPickup > 0 },
        { label: "فاکتورهای پرداخت‌نشده", value: unpaidInvoices, href: "/invoices?status=unpaid", icon: "receipt", tone: "red" },
      ]
    : isAccountant
    ? [
        { label: "صورتحساب ماه", value: fmtMoney(revenueMonth), href: "/finance", icon: "trending-up", tone: "emerald" },
        { label: "هزینه‌ها (ماه)", value: fmtMoney(expensesMonth), href: "/expenses", icon: "banknote-down", tone: "amber" },
        { label: "مطالبات", value: fmtMoney(receivables), href: "/invoices?status=unpaid", icon: "banknote", tone: "red", alert: receivables > 0 },
        { label: "دریافتی امروز", value: fmtMoney(paymentsToday), href: "/payments", icon: "hand-coins", tone: "brand" },
      ]
    : [
        { label: "پذیرش‌های فعال", value: activeCount, href: "/repairs/board", icon: "wrench", tone: "brand" },
        { label: "صورتحساب ماه", value: fmtMoney(revenueMonth), href: "/finance", icon: "trending-up", tone: "emerald" },
        { label: "هزینه‌ها (ماه)", value: fmtMoney(expensesMonth), href: "/expenses", icon: "banknote-down", tone: "amber" },
        { label: "مطالبات", value: fmtMoney(receivables), href: "/invoices?status=unpaid", icon: "banknote", tone: "red", alert: receivables > 0 },
      ];

  const secondaryKpis = [
    { label: "پذیرش‌های امروز", perm: 'repairs.view', value: repairsToday },
    { label: "تحویل‌شده (۳۰ روز)", perm: 'repairs.view', value: delivered30 },
    { label: "دستگاه‌های در تعمیرگاه", perm: 'repairs.view', value: devicesInShop },
    { label: "تعمیرات گارانتی", perm: 'repairs.view', value: warrantyRepairs },
    { label: "تحویل‌نشده ۳ روز+", perm: 'repairs.view', value: unclaimed, alert: unclaimed > 0 },
    { label: "مشتریان جدید (۳۰ روز)", perm: 'customers.view', value: newCustomers30 },
    { label: "سفارش‌های خرید باز", perm: 'purchasing.view', value: openPOs },
    { label: "کالاهای کم‌موجود", perm: 'inventory.view', value: lowStock.length + outOfStock.length, alert: lowStock.length + outOfStock.length > 0 },
  ];

  // دسترسی سریع — فقط میان‌برهایی که کاربر مجوزشان را دارد (لینک بی‌دسترسی نمایش داده نمی‌شود)
  const quickActions = [
    { href: "/repairs/new", label: "پذیرش جدید", icon: "wrench", perm: "repairs.create" },
    { href: "/customers/new", label: "مشتری جدید", icon: "user-plus", perm: "customers.create" },
    { href: "/pos", label: "فروش جدید", icon: "cart", perm: "sales.create" },
    { href: "/payments/new", label: "ثبت پرداخت", icon: "banknote", perm: "payments.create" },
    { href: "/expenses/new", label: "هزینه جدید", icon: "banknote-down", perm: "expenses.manage" },
    { href: "/purchase-orders/new", label: "سفارش خرید", icon: "truck", perm: "purchasing.manage" },
  ].filter(a=>can(a.perm)&&hasPageAccess(data.permissions,a.href));

  // چیدمان ثابت و نقش‌محور — شخصی‌سازی داشبورد حذف شده است
  const layout = DASHBOARD_LAYOUT[role] ?? DASHBOARD_LAYOUT.default;

  // ——— محتوای هر ویجت (سمت سرور رندر می‌شود) ———
  const widgetContent: Record<WidgetId, React.ReactNode> = {
    charts: (
      <Panel title="روند ۳۰ روز گذشته" icon="trending-up" tone="brand">
        <DeferredDashboardCharts
          revenue={revSeries.map((r) => ({ d: r.d, v: rialToDisplay(Number(r.v)) }))}
          repairs={repairSeries.map((r) => ({ d: r.d, c: r.c }))}
          unit={getCurrencyUnit() === "rial" ? "ریال" : "تومان"}
        />
      </Panel>
    ),
    secondary: (
      <Panel title="نگاه امروز" icon="calendar" tone="zinc">
        <div className="grid grid-cols-2 gap-2.5">
          {secondaryKpis.filter(k=>!app||can(k.perm)).map((k) => (
            <div
              key={k.label}
              className={`rounded-lg border p-2.5 ${
                k.alert ? "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10" : "border-zinc-200 dark:border-zinc-800"
              }`}
            >
              <div className="text-lg font-semibold tabular-nums">{k.value}</div>
              <div className="text-xs leading-tight text-zinc-500 dark:text-zinc-400">{k.label}</div>
            </div>
          ))}
        </div>
      </Panel>
    ),
    money: (isOwnerLike || isAccountant) ? (
      <Panel title="پول امروز" icon="banknote" tone="emerald" href="/finance" hrefLabel="مالی">
        <div className="flex h-full flex-col justify-between gap-4">
          <div className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800/70">
            <div className="flex items-center justify-between gap-2 py-2"><span className="text-zinc-500 dark:text-zinc-400">فروش صندوق</span><span className="font-medium tabular-nums">{fmtMoney(salesToday)}</span></div>
            <div className="flex items-center justify-between gap-2 py-2"><span className="text-zinc-500 dark:text-zinc-400">دریافتی‌ها</span><span className="font-medium tabular-nums">{fmtMoney(paymentsToday)}</span></div>
            <div className="flex items-center justify-between gap-2 py-2"><span className="text-zinc-500 dark:text-zinc-400">فروش و فاکتور ماه (بدون تکرار)</span><span className="font-medium tabular-nums">{fmtMoney(revenueMonth)}</span></div>
            <div className="flex items-center justify-between gap-2 py-2"><span className="text-zinc-500 dark:text-zinc-400">مطالبات</span><span className="font-medium tabular-nums text-amber-600 dark:text-amber-400">{fmtMoney(receivables)}</span></div>
          </div>
          <div className="flex items-center justify-between border-t border-zinc-200 pt-3 text-[12px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            <span>ورودی نقدی امروز</span>
            <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">{fmtMoney(paymentsToday)}</span>
          </div>
        </div>
      </Panel>
    ) : null,
    upcoming: canFinancial && upcomingDue.length > 0 ? (
      <Panel title="سررسیدهای ۷ روز آینده" icon="calendar-days" tone="amber" href="/calendar" hrefLabel="تقویم" badge={faNum(upcomingDue.length)} scroll>
        <div className="space-y-2">
          {upcomingDue.map((e, i) => (
            <Link key={i} href={e.href} className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 py-2.5 text-sm transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/60">
              <span className="flex items-center gap-2 truncate">
                <i className={`inline-block w-2 h-2 rounded-full shrink-0 ${e.kind === "check_in" ? "bg-emerald-500" : e.kind === "check_out" ? "bg-red-500" : e.kind === "installment" ? "bg-amber-500" : "bg-violet-500"}`} />
                <span className="truncate">{e.title}</span>
              </span>
              <span className="text-xs text-zinc-400 shrink-0">{e.jdate}</span>
            </Link>
          ))}
        </div>
      </Panel>
    ) : null,
    inventory: (
      <Panel title="هشدارهای انبار" icon="package-minus" tone="red" href="/parts?filter=low" hrefLabel="همه" badge={faNum(outOfStock.length + lowStock.length)} scroll>
        <div className="space-y-2">
          {outOfStock.map((p) => (
            <Link key={p.id} href={`/parts/${p.id}`} className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm dark:border-red-500/30 dark:bg-red-500/10">
              <span className="truncate">{p.name}</span>
              <span className="badge-red">اتمام موجودی</span>
            </Link>
          ))}
          {lowStock.map((p) => (
            <Link key={p.id} href={`/parts/${p.id}`} className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
              <span className="truncate">{p.name}</span>
              <span className="badge-amber">{faNum(p.qty)} عدد باقی‌مانده</span>
            </Link>
          ))}
          {lowStock.length === 0 && outOfStock.length === 0 && (
            <p className="py-2 text-sm text-zinc-400">سطح موجودی سالم است</p>
          )}
        </div>
      </Panel>
    ),
    quick: (
      <Panel title="دسترسی سریع" icon="sliders" tone="zinc" bodyClassName="p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-3 lg:grid-cols-6">
          {quickActions.map((a, i) => (
            <Link key={a.href} href={a.href} className={`${i === 0 ? "btn-primary" : "btn-secondary"} min-w-0 justify-start gap-1.5 px-2.5`}>
              <Icon name={a.icon} size={15} className="shrink-0 opacity-70" />
              <span className="truncate">{a.label}</span>
            </Link>
          ))}
          {quickActions.length === 0 && (
            <p className="col-span-full py-1 text-xs text-zinc-500">برای نقش شما میان‌بری تعریف نشده است — از منوی کنار استفاده کنید.</p>
          )}
        </div>
      </Panel>
    ),
    statusChart: (
      <Panel title="وضعیت پذیرش‌ها" icon="clipboard" tone="purple" href="/repairs/board" hrefLabel="تابلو" badge={faNum(statusDist.length)} scroll>
        <div className="space-y-2">
          {statusDist.map((s) => {
            const pct = statusTotal > 0 ? Math.round((s.c / statusTotal) * 100) : 0;
            return (
              <Link key={s.name} href={`/repairs?status=${encodeURIComponent(s.name)}`} className="block group">
                <div className="flex items-center justify-between text-[13px] mb-1">
                  <span className="flex items-center gap-2 truncate">
                    <i className="inline-block w-2.5 h-2.5 rounded-full shrink-0" style={{ background: s.color }} />
                    <span className="truncate">{statusFa(s.name)}</span>
                  </span>
                  <span className="text-zinc-500 shrink-0">{faNum(s.c)} ({faNum(pct)}٪)</span>
                </div>
                <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                  <div className="h-full rounded-full transition-all group-hover:opacity-80" style={{ width: `${pct}%`, background: s.color }} />
                </div>
              </Link>
            );
          })}
          {statusDist.length === 0 && <p className="py-2 text-sm text-zinc-400">هنوز پذیرشی ثبت نشده است</p>}
        </div>
      </Panel>
    ),
    recentPayments: (
      <Panel title="آخرین پرداخت‌ها" icon="banknote" tone="emerald" href="/payments" hrefLabel="همه" badge={faNum(recentPayments.length)} scroll>
        <div className="space-y-2">
          {recentPayments.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
              <span className="flex items-center gap-2 truncate">
                <i className={`inline-block w-2 h-2 rounded-full shrink-0 ${p.direction === "in" ? "bg-emerald-500" : "bg-red-500"}`} />
                <span className="truncate">{p.cn ?? "بدون مشتری"}</span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-zinc-400">{methodFa(p.method)}</span>
                <span className={`font-medium ${p.direction === "in" ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                  {p.direction === "in" ? "+" : "−"}{fmtMoney(p.amount)}
                </span>
              </span>
            </div>
          ))}
          {recentPayments.length === 0 && <p className="py-2 text-sm text-zinc-400">هنوز پرداختی ثبت نشده است</p>}
        </div>
      </Panel>
    ),
    shopStats: (
      <Panel title="آمار کلی تعمیرگاه" icon="bar-chart" tone="brand">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {[
            { label: "کل پذیرش‌ها", perm: 'repairs.view', value: faNum(totalRepairs), icon: "wrench" },
            { label: "تحویل‌شده", perm: 'repairs.view', value: faNum(deliveredTotal), icon: "check-circle" },
            { label: "مشتریان", perm: 'customers.view', value: faNum(totalCustomers), icon: "users" },
            { label: "دستگاه‌ها", perm: 'devices.view', value: faNum(totalDevices), icon: "phone" },
            { perm:'repairs.view', label: "میانگین زمان تعمیر", value: avgRepairDays > 0 ? `${faNum(avgRepairDays)} روز` : "—", icon: "timer" },
            { perm:'repairs.view', label: "نرخ تعمیر موفق", value: successRate > 0 ? `${faNum(successRate)}٪` : "—", icon: "trending-up" },
          ].filter(s=>!app||can(s.perm)).map((s) => (
            <MiniStat key={s.label} icon={s.icon} label={s.label} value={s.value} />
          ))}
        </div>
      </Panel>
    ),
  };

  // ویجت‌های بدون محتوا برای این نقش (مثل بخش مالی برای تعمیرکار) نمایش داده نمی‌شوند
  const visibleWidgets = layout.filter(id=>widgetContent[id]!=null&&(!app||(
    id==='money'||id==='upcoming'?canFinancial:
    id==='recentPayments'?canFinancial&&can('payments.view'):
    id==='inventory'?can('inventory.view'):
    id==='statusChart'?can('repairs.view'):
    id==='charts'?canFinancial||can('repairs.view'):
    id==='shopStats'?can('repairs.view')||can('customers.view')||can('devices.view'):true
  )));

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6 space-y-5">
      <div className="page-head">
        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight sm:text-xl">
            <TehranGreeting serverNow={serverNow}/>، {user.name.split(" ")[0]}
          </h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-zinc-500 dark:text-zinc-400">
            <span>{jalaliToday}</span>
            <span className="text-zinc-300 dark:text-zinc-600">·</span>
            <span className="chip">{ROLE_LABELS[role] ?? role}</span>
            <span className="chip">{scope.branchId == null ? "همهٔ شعبه‌ها" : branchName}</span>
            <span className={delayed > 0 ? "text-amber-600 dark:text-amber-400" : ""}>
              {app&&!can('repairs.view')?'نمایش بر اساس دسترسی شما':delayed > 0 ? `${toFaDigits(delayed)} پذیرش از تاریخ وعده گذشته` : "همه‌چیز امروز مرتب است"}
            </span>
          </p>
        </div>
      </div>

      {/* شاخص‌های نقش */}
      <div className="panel-field-grid items-stretch gap-3">
        {kpis.filter(k=>hasPageAccess(data.permissions,k.href)).map((k) => (
          <KpiTile key={k.label} href={k.href} icon={k.icon} label={k.label} value={k.value} tone={k.tone} alert={k.alert} />
        ))}
      </div>

      {/* چیدمان نقش‌محور روی شبکهٔ ۶ ستونی — با چیدمان dense هیچ خانهٔ خالی نمی‌ماند */}
      <div className="grid items-stretch gap-4 lg:grid-cols-6 lg:[grid-auto-flow:row_dense]">
        {visibleWidgets.map((id) => (
          <div key={id} className={`min-w-0 ${WIDGET_SPAN[id] ?? "lg:col-span-2"}`}>
            {widgetContent[id]}
          </div>
        ))}
      </div>
    </div>
  );
}

type WidgetId =
  | "charts"
  | "secondary"
  | "money"
  | "upcoming"
  | "inventory"
  | "quick"
  | "statusChart"
  | "recentPayments"
  | "shopStats";

/** ترتیب ویجت‌های هر نقش — «دسترسی سریع» همیشه اول، بعد کار جاری، بعد هشدارها و مالی، آخر آمار */
const DASHBOARD_LAYOUT: Record<string, WidgetId[]> = {
  // صاحب کسب‌وکار، مدیر سیستم و مدیر
  default: ["quick", "money", "charts", "statusChart", "upcoming", "inventory", "secondary", "recentPayments", "shopStats"],
  // حسابدار: پول و سررسیدها جلوتر
  accountant: ["quick", "money", "charts", "recentPayments", "upcoming", "shopStats"],
  // تعمیرکار: صف کار و وضعیت‌ها، بدون بخش مالی
  technician: ["quick", "secondary", "statusChart", "shopStats"],
  // پذیرش: صف کار، آماده‌تحویل‌ها و سررسیدهای کاری
  reception: ["quick", "secondary", "upcoming", "recentPayments", "statusChart"],
  // انباردار: هشدارهای انبار اول
  inventory: ["quick", "inventory", "secondary", "statusChart", "shopStats"],
};

const METHOD_FA: Record<string, string> = { cash: "نقدی", pos: "کارتخوان", card: "کارت", transfer: "حواله", check: "چک", credit: "نسیه" };
function methodFa(m: string) { return METHOD_FA[m] ?? m; }
