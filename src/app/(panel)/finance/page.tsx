import Link from "next/link";
import {Icon} from "@/components/icon";
import {readyApplicationPostgres} from "@/lib/db/pg-application";
import {postgresOperationalFinance,postgresFinanceBreakdowns} from "@/lib/db/pg-operational-finance";
import {postgresFinancialStatements} from "@/lib/db/postgres-ledger-reports";
import {requirePageContext} from "@/lib/page-access";
import {currencyUnitLabel,fmtDate,fmtMoney,fmtMoneyNumber,toFaDigits} from "@/lib/format";
import {hasPerm} from "@/lib/perms-shared";
import {FinanceCharts} from "./finance-charts";
import {FinanceNavigation} from "./finance-navigation";

export const dynamic = "force-dynamic";

const ranges = [
  {key:"month",label:"ماه میلادی جاری",days:0},
  {key:"7d",label:"۷ روز",days:7},
  {key:"30d",label:"۳۰ روز",days:30},
  {key:"90d",label:"۹۰ روز",days:90},
] as const;

function dateOffset(now:Date, days:number) {
  return new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+days)).toISOString().slice(0,10);
}

export default async function FinancePage({searchParams}:{searchParams:Promise<{range?:string}>}) {
  const context=await requirePageContext("/finance");
  const {token,currencyUnit:unit,permissions,session}=context;
  const branch=context.scope?.branchId??null;
  const branchLabel=context.branches.find(item=>item.id===branch)?.name??"همهٔ شعب";
  const selected=(await searchParams).range;
  const range=ranges.find(option=>option.key===selected)??ranges[0];
  const now=new Date(),today=dateOffset(now,0),until=dateOffset(now,1);
  const from=range.days?dateOffset(now,1-range.days):today.slice(0,7)+"-01";
  const {database,schema}=await readyApplicationPostgres();
  if(!token)throw new Error("Authenticated financial context requires a session token");
  const {report,posted,byTech,byService}=await database.transaction(async()=>{
    const report=await postgresOperationalFinance(database,schema,token,branch,from,until,from);
    const posted=await postgresFinancialStatements(database,schema,token,{branch_id:branch,from,to:today});
    return {report,posted,...await postgresFinanceBreakdowns(database,schema,token,branch,from,until)};
  },{isolation:"repeatable read",readOnly:true});

  const aging=[
    {name:"سرنرسیده",amount:report.aging.current},
    {name:"۱ تا ۳۰ روز",amount:report.aging.d30},
    {name:"۳۱ تا ۶۰ روز",amount:report.aging.d60},
    {name:"۶۱ تا ۹۰ روز",amount:report.aging.d90},
    {name:"بیش از ۹۰ روز",amount:report.aging.d90p},
    {name:"بدون تاریخ معتبر",amount:report.aging.undated},
  ];
  const agedTotal=aging.reduce((sum,row)=>sum+row.amount,BigInt(0));
  const accountingHref=(section:string)=>`/finance/accounting?section=${section}&from=${from}&to=${today}`;
  const operations=[
    {label:"دریافت وصول‌شده",amount:report.cashIn},
    {label:"پرداخت و استرداد",amount:report.cashOut},
    {label:"هزینه‌های ثبت‌شده",amount:report.expenses},
  ];
  const balances=[
    {label:"مطالبات مشتریان",amount:report.receivables},
    {label:"بدهی فاکتورهای خرید",amount:report.payables},
    {label:"ارزش موجودی انبار",amount:report.inventoryValue},
  ];

  return (
    <div className="mx-auto max-w-[100rem] min-w-0 space-y-5 p-3 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-1 flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300"><Icon name="landmark" size={16}/>{branchLabel}</div>
          <h1 className="text-2xl font-black tracking-tight sm:text-3xl">مرکز مالی</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasPerm(permissions,"payments.create")&&hasPerm(permissions,"payments.view")&&<Link href="/payments/new" className="btn-secondary min-h-11">ثبت دریافت و پرداخت</Link>}
          <Link href={accountingHref("trial")} className="btn-primary min-h-11"><Icon name="list" size={17}/>دفتر حسابداری</Link>
        </div>
      </header>

      <div className="card flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4">
        <nav aria-label="بازهٔ گزارش" className="flex flex-wrap gap-1">
          {ranges.map(option=><Link href={option.key==="month"?"/finance":`/finance?range=${option.key}`} key={option.key}
            aria-current={range.key===option.key?"page":undefined}
            className={`flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold transition-colors ${range.key===option.key?"bg-emerald-100 text-emerald-950 dark:bg-emerald-900 dark:text-emerald-50":"text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10"}`}>{option.label}</Link>)}
        </nav>
        <span className="px-2 text-sm text-zinc-600 dark:text-zinc-300">{fmtDate(from)} تا {fmtDate(today)} <bdi dir="ltr">(UTC)</bdi></span>
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <section aria-labelledby="finance-cash" className="min-w-0 overflow-hidden rounded-2xl border border-emerald-900 bg-linear-to-br from-emerald-950 via-emerald-950 to-teal-900 p-5 text-emerald-50 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-emerald-100"><Icon name="banknote" size={18}/><h2 id="finance-cash">خالص جریان عملیاتی</h2></div>
          <p className="mt-3 flex flex-wrap items-baseline gap-x-2"><bdi dir="ltr" className="min-w-0 text-3xl font-black break-all tabular-nums sm:text-4xl">{fmtMoneyNumber(report.netFlow,unit)}</bdi><span className="text-sm text-emerald-100">{currencyUnitLabel(unit)}</span></p>
          <p className="mt-2 text-sm leading-relaxed text-emerald-100">دریافت‌های وصول‌شده، از جمله پیش‌پرداخت‌ها، پس از کسر پرداخت‌ها و هزینه‌های ثبت‌شده</p>
          <dl className="mt-5 grid gap-3 border-t border-emerald-700/70 pt-4 sm:grid-cols-3">
            {operations.map(row=><div key={row.label} className="min-w-0"><dt className="text-xs text-emerald-100">{row.label}</dt><dd dir="auto" className="mt-1 font-bold wrap-anywhere">{fmtMoney(row.amount,unit)}</dd></div>)}
          </dl>
        </section>
        <section className="card flex min-w-0 flex-col p-5 sm:p-6" aria-labelledby="finance-posted">
          <div className="flex flex-wrap justify-between gap-2"><h2 id="finance-posted" className="font-bold">نتیجهٔ دوره در دفترکل</h2><Link href={accountingHref("statements")} className="text-sm font-semibold text-emerald-800 underline-offset-4 hover:underline dark:text-emerald-300">صورت‌های مالی</Link></div>
          <p className="my-3 font-black text-2xl wrap-anywhere">{fmtMoney(posted.profit,unit)}</p>
          <p className="text-sm text-zinc-600 dark:text-zinc-300">بر اساس اسناد نهایی در همین بازه</p>
          {posted.acceptance==="review_required_no_verified_opening_balances"&&<p className="mt-2 text-sm text-amber-800 dark:text-amber-300">افتتاحیهٔ تأییدشده در این محدوده ثبت نشده است.</p>}
          <Link href={accountingHref("events")} className="mt-3 flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-white/10">
            <span>رویدادهای نیازمند رسیدگی</span><strong className={posted.pendingEvents?"text-amber-800 dark:text-amber-300":""}>{toFaDigits(posted.pendingEvents)}</strong>
          </Link>
        </section>
      </div>

      <section className="card grid gap-3 p-4 sm:grid-cols-3 sm:p-5" aria-label="مانده‌های فعلی">
        {balances.map(row=><div className="min-w-0" key={row.label}><p className="text-sm text-zinc-600 dark:text-zinc-300">{row.label}</p><p className="mt-1 text-lg font-bold wrap-anywhere">{fmtMoney(row.amount,unit)}</p></div>)}
      </section>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <section className="card min-w-0 p-4 sm:p-5">
          <h2 className="font-bold">ورود و خروج وجه</h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">خروج وجه شامل هزینه‌های ثبت‌شده است.</p>
          <FinanceCharts flow={report.flow} from={from} to={today} unit={unit}/>
        </section>
        <section className="card min-w-0 p-4 sm:p-5">
          <h2 className="font-bold">عمر مطالبات فاکتورها</h2>
          {agedTotal===BigInt(0)?<p className="mt-3 text-sm text-zinc-600 dark:text-zinc-300">ماندهٔ فاکتور مشتری وجود ندارد.</p>:<dl className="mt-3 grid gap-3">
            {aging.map(row=><div key={row.name} className="space-y-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm"><dt>{row.name}</dt><dd className="font-semibold wrap-anywhere">{fmtMoney(row.amount,unit)}</dd></div>
              <progress className="block h-1.5 w-full accent-emerald-700" aria-label={row.name} max={10000} value={Number(row.amount*BigInt(10000)/agedTotal)}/>
            </div>)}
          </dl>}
        </section>
      </div>

      <FinanceNavigation permissions={permissions} central={["owner","admin"].includes(session.user.role)}/>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="card min-w-0 p-4 sm:p-5">
          <h2 className="font-bold">اقلام فاکتور به تفکیک تعمیرکار</h2>
          {byTech.length? <dl className="mt-2 divide-y divide-zinc-200 dark:divide-zinc-800">
            {byTech.map(row=><div className="flex flex-wrap justify-between gap-x-3 py-2 text-sm" key={row.id}><dt className="wrap-anywhere">{row.name}</dt><dd className="font-semibold wrap-anywhere">{fmtMoney(row.revenue,unit)}{row.revenue>BigInt(0)&&<span className="block text-xs font-normal text-zinc-600 dark:text-zinc-300">حاشیهٔ اقلام <bdi>{toFaDigits(String((row.revenue-row.cost)*BigInt(100)/row.revenue))}٪</bdi></span>}</dd></div>)}
          </dl>:<p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">در این بازه فاکتور تعمیر ثبت نشده است.</p>}
        </section>
        <section className="card min-w-0 p-4 sm:p-5">
          <h2 className="font-bold">اقلام خدمات به تفکیک دسته</h2>
          {byService.length?<dl className="mt-2 divide-y divide-zinc-200 dark:divide-zinc-800">
            {byService.map(row=><div key={row.category} className="flex flex-wrap justify-between gap-x-3 py-2 text-sm"><dt className="wrap-anywhere">{row.category||"دسته‌بندی‌نشده"}</dt><dd className="font-semibold wrap-anywhere">{fmtMoney(row.revenue,unit)}</dd></div>)}
          </dl>:<p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">در این بازه قلم خدمات کاتالوگ ثبت نشده است.</p>}
        </section>
      </div>
    </div>
  );
}
